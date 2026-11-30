import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createGeminiGateway,
  createGroqGateway,
  createOllamaGateway,
  createOpenRouterGateway,
} from '@/gateways/llm';
import { createCloudflareGateway } from '@/gateways/llm/cloudflare.gateway.js';
import { createSarvamGateway } from '@/gateways/llm/sarvam.gateway.js';
import { logger } from '@/logger';
import { OPENROUTER_LLAMA_MODEL } from '@/interfaces/llm';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('provider LLM gateways', () => {
  it('preserves Groq answer generation and streaming request behavior', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"answer":"grounded"}' } }],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          'data: {"choices":[{"delta":{"content":"one"}}]}\n\n' +
            'data: {"choices":[{"delta":{"content":" two"}}]}\n\n' +
            'data: [DONE]\n\n',
          { status: 200 },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);
    const gateway = createGroqGateway({
      model: 'configured-groq-answer',
      apiKey: 'secret',
      baseUrl: 'https://groq.example/openai/v1',
    });

    await expect(
      gateway.chat({
        messages: [{ role: 'user', content: 'answer' }],
        maxTokens: 150,
      }),
    ).resolves.toBe('{"answer":"grounded"}');
    const tokens: string[] = [];
    for await (const token of gateway.stream({
      messages: [{ role: 'user', content: 'stream' }],
      maxTokens: 150,
    }))
      tokens.push(token);

    expect(tokens).toEqual(['one', ' two']);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({
      model: 'configured-groq-answer',
      max_tokens: 150,
    });
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toMatchObject({
      model: 'configured-groq-answer',
      max_tokens: 150,
      stream: true,
    });
  });

  it('uses the same OpenAI-compatible implementation for OpenRouter', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: 'answer' } }],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const gateway = createOpenRouterGateway({
      model: OPENROUTER_LLAMA_MODEL,
      apiKey: 'secret',
      baseUrl: 'https://openrouter.example/api/v1',
    });

    await expect(
      gateway.chat({
        messages: [{ role: 'user', content: 'hello' }],
      }),
    ).resolves.toBe('answer');
    expect(gateway).toMatchObject({
      name: 'openrouter',
      model: OPENROUTER_LLAMA_MODEL,
    });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://openrouter.example/api/v1/chat/completions',
      expect.any(Object),
    );
  });

  it('checks Ollama health and requests answers from the chat API', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            models: [{ name: 'configured-ollama-model' }],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            message: { content: 'OK' },
            total_duration: 2_000_000,
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            message: { content: '{"intent":"MOVIE_FACT"}' },
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);
    const gateway = createOllamaGateway({
      model: 'configured-ollama-model',
      baseUrl: 'http://ollama.example',
      answerTimeoutMs: 90_000,
      readinessTimeoutMs: 100_000,
      keepAlive: '15m',
      contextLength: 8_192,
    });

    await gateway.initialize();
    await expect(
      gateway.chat({
        messages: [{ role: 'user', content: 'hello' }],
      }),
    ).resolves.toBe('{"intent":"MOVIE_FACT"}');
    expect(fetchMock.mock.calls[0]?.[0]).toBe('http://ollama.example/api/tags');
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toMatchObject({
      model: 'configured-ollama-model',
      stream: false,
      keep_alive: '15m',
      options: { num_ctx: 8_192, num_predict: 2 },
    });
    expect(JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body))).toMatchObject({
      model: 'configured-ollama-model',
      keep_alive: '15m',
      options: { num_ctx: 8_192 },
    });
  });

  it('fails readiness when the configured Ollama model is not installed', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ models: [{ name: 'another-model' }] }), {
            status: 200,
          }),
        ),
    );
    const gateway = createOllamaGateway({
      model: 'missing-model',
      baseUrl: 'http://localhost:11434',
    });

    await expect(gateway.initialize()).rejects.toThrow(
      'Ollama model "missing-model" is not installed',
    );
  });

  it('reports a friendly error when Ollama is unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    const gateway = createOllamaGateway({
      model: 'configured-ollama-model',
      baseUrl: 'http://localhost:11434',
    });

    await expect(gateway.initialize()).rejects.toThrow(
      'Ollama server is not running.\nStart it using:\n\nollama serve',
    );
  });

  it('maps chat messages to the Gemini API', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: '{"result":"ok"}' }] } }],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const gateway = createGeminiGateway({
      model: 'configured-gemini-model',
      apiKey: 'secret',
    });

    await expect(
      gateway.chat({
        messages: [
          { role: 'system', content: 'system' },
          { role: 'user', content: 'hello' },
        ],
      }),
    ).resolves.toBe('{"result":"ok"}');
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      '/models/configured-gemini-model:generateContent?key=secret',
    );
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({
      systemInstruction: { parts: [{ text: 'system' }] },
    });
  });

  it('sends the Sarvam key header and reasoning effort, with a 120 s timeout', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: 'Nolan.' } }] }), {
        status: 200,
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const info = vi.spyOn(logger, 'info');
    const gateway = createSarvamGateway({
      model: 'sarvam-105b',
      apiKey: 'secret',
      baseUrl: 'https://sarvam.example/v2',
      reasoningEffort: 'low',
    });

    await expect(
      gateway.chat({ messages: [{ role: 'user', content: 'Who?' }] }),
    ).resolves.toBe('Nolan.');
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.headers).toMatchObject({ 'api-subscription-key': 'secret' });
    expect(JSON.parse(String(init.body))).toMatchObject({ reasoning_effort: 'low' });
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'sarvam', timeoutMs: 120_000 }),
      'LLM provider request completed',
    );
  });

  it('calls Cloudflare Workers AI on the account URL with a bearer token', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: 'Nolan.' } }] }), {
        status: 200,
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const gateway = createCloudflareGateway({
      model: '@cf/openai/gpt-oss-120b',
      apiToken: 'token',
      accountId: 'acc123',
      baseUrl: 'https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1',
    });

    await expect(
      gateway.chat({ messages: [{ role: 'user', content: 'Who?' }] }),
    ).resolves.toBe('Nolan.');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://api.cloudflare.com/client/v4/accounts/acc123/ai/v1/chat/completions',
    );
    expect(init.headers).toMatchObject({ authorization: 'Bearer token' });
    expect(JSON.parse(String(init.body))).toMatchObject({
      model: '@cf/openai/gpt-oss-120b',
      reasoning_effort: 'low',
    });
  });
});
