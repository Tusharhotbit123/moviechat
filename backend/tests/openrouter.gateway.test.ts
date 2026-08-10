import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOpenRouterGateway } from '@/gateways/llm';
import { OPENROUTER_LLAMA_MODEL } from '@/interfaces/llm';

const API_KEY = 'openrouter-unit-test-secret';
const BASE_URL = 'https://openrouter.example/api/v1';

const gateway = () => createOpenRouterGateway({
  model: OPENROUTER_LLAMA_MODEL,
  apiKey: API_KEY,
  baseUrl: BASE_URL,
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('OpenRouter Llama gateway', () => {
  it('maps the internal request and non-streaming response', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({
        choices: [{ message: { content: '  OPENROUTER_OK  ' } }],
      }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(gateway().chat({
      messages: [
        { role: 'system', content: 'Use supplied evidence.' },
        { role: 'user', content: 'Who directed Inception?' },
        { role: 'assistant', content: 'Earlier answer.' },
      ],
      temperature: 0.15,
      maxTokens: 73,
    })).resolves.toBe('OPENROUTER_OK');

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE_URL}/chat/completions`);
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({
      authorization: `Bearer ${API_KEY}`,
      'content-type': 'application/json',
    });
    expect(JSON.parse(String(init.body))).toEqual({
      model: OPENROUTER_LLAMA_MODEL,
      messages: [
        { role: 'system', content: 'Use supplied evidence.' },
        { role: 'user', content: 'Who directed Inception?' },
        { role: 'assistant', content: 'Earlier answer.' },
      ],
      temperature: 0.15,
      max_tokens: 73,
    });
  });

  it('maps OpenRouter SSE deltas through the existing stream abstraction', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
      'data: {"choices":[{"delta":{"content":"Llama"}}]}\n\n'
      + 'data: {"choices":[{"delta":{"content":" answer"}}]}\n\n'
      + 'data: [DONE]\n\n',
      { status: 200 },
    )));
    const tokens: string[] = [];

    for await (const token of gateway().stream({
      messages: [{ role: 'user', content: 'stream' }],
      temperature: 0,
      maxTokens: 10,
    })) tokens.push(token);

    expect(tokens).toEqual(['Llama', ' answer']);
    const fetchMock = vi.mocked(fetch);
    const request: unknown = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(request).toMatchObject({
      model: OPENROUTER_LLAMA_MODEL,
      stream: true,
      temperature: 0,
      max_tokens: 10,
    });
  });

  it.each([
    [401, 'authentication'],
    [403, 'authorization'],
    [429, 'rate limit'],
    [500, 'provider'],
  ])('normalizes HTTP %i failures without exposing credentials', async (status, label) => {
    const fetchMock = vi.fn().mockImplementation(async () =>
      new Response(`${label} failed for ${API_KEY}`, { status }));
    vi.stubGlobal('fetch', fetchMock);

    const operation = gateway().chat({
      messages: [{ role: 'user', content: 'hello' }],
    });

    await expect(operation).rejects.toThrow(`openrouter request failed: HTTP ${status}`);
    await expect(operation).rejects.not.toThrow(API_KEY);
    expect(fetchMock).toHaveBeenCalledTimes(status === 429 || status >= 500 ? 3 : 1);
  });

  it('normalizes network failures into the existing provider error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network unavailable')));

    await expect(gateway().chat({
      messages: [{ role: 'user', content: 'hello' }],
    })).rejects.toThrow('openrouter request failed: network unavailable');
  });

  it('rejects any model other than the configured Llama 3.1 8B model', () => {
    expect(() => createOpenRouterGateway({
      model: 'meta-llama/another-model',
      apiKey: API_KEY,
      baseUrl: BASE_URL,
    })).toThrow(`OpenRouter model must be ${OPENROUTER_LLAMA_MODEL}`);
  });
});
