import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import type { Prompt } from '@/services/chat/3PromptAssembly/index.js';
import { GenerationService } from './generation.service.js';
import { parseRetrieveRequest } from './retrieveRequest.js';

type Reply = Readonly<{ status?: number; content?: string; headers?: Record<string, string> }>;

const prompt: Prompt = { systemPrompt: 'system', userPrompt: 'question', history: [], references: [] };
const [answer, fallback] = GenerationService.endpoints;
const noFallback = !fallback;

const respond = ({ status = 200, content = 'Christopher Nolan directed it [F1].', headers = {} }: Reply): Response => {

  const body = status === 200
    ? { choices: [{ message: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 120, completion_tokens: 9 } }
    : { error: 'failed' };
  const response = new Response(JSON.stringify(body), { status, headers });

  return response;

};

const mockFetch = (replies: Record<string, (Reply | Error)[]>) => {

  const fetchMock = mock.method(globalThis, 'fetch', async (input: string | URL) => {

    const url = String(input);
    const endpoint = url.startsWith(answer!.url.replace(/\/+$/u, '')) ? 'answer' : 'fallback';
    const next = replies[endpoint]?.shift() ?? { status: 500, headers: { 'retry-after': '0' } };
    if (next instanceof Error) throw next;
    const response = respond(next);

    return response;

  });

  return fetchMock;

};

describe('GenerationService.reply', () => {

  afterEach(() => {

    mock.restoreAll();

  });

  it('sends an OpenAI-compatible request with a Bearer key to the answer endpoint', async () => {

    const fetchMock = mockFetch({ answer: [{}] });
    await GenerationService.reply(prompt);
    const [url, init] = fetchMock.mock.calls[0]!.arguments as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    const headers = init.headers as Record<string, string>;

    assert.ok(url.endsWith('/chat/completions'));
    assert.equal(headers.authorization, `Bearer ${answer!.apiKey}`);
    assert.equal(body.model, answer!.model);
    assert.equal(body.temperature, 0);
    assert.deepEqual(body.messages, [{ role: 'system', content: 'system' }, { role: 'user', content: 'question' }]);

  });

  it('returns the reply text without thinking blocks, with the model and token usage', async () => {

    mockFetch({ answer: [{ content: '<think>plan the answer</think> Nolan [F1].' }] });
    const generation = await GenerationService.reply(prompt);

    assert.equal(generation.text, 'Nolan [F1].');
    assert.equal(generation.model, answer!.model);
    assert.equal(generation.finishReason, 'stop');
    assert.deepEqual(generation.usage, { input: 120, output: 9 });

  });

  it('retries a rate-limited request once after Retry-After', async () => {

    const fetchMock = mockFetch({ answer: [{ status: 429, headers: { 'retry-after': '0' } }, {}] });
    const generation = await GenerationService.reply(prompt);

    assert.equal(fetchMock.mock.callCount(), 2);
    assert.equal(generation.model, answer!.model);

  });

  it('uses the fallback without retrying when the answer endpoint rejects the request', { skip: noFallback }, async () => {

    const fetchMock = mockFetch({ answer: [{ status: 401 }], fallback: [{}] });
    const generation = await GenerationService.reply(prompt);

    assert.equal(fetchMock.mock.callCount(), 2);
    assert.equal(generation.model, fallback!.model);

  });

  it('uses the fallback when the answer endpoint returns an empty reply', { skip: noFallback }, async () => {

    mockFetch({ answer: [{ content: '<think>only thinking</think>' }], fallback: [{}] });
    const generation = await GenerationService.reply(prompt);

    assert.equal(generation.model, fallback!.model);

  });

  it('does not retry a timed-out request', { skip: noFallback }, async () => {

    const timeout = new DOMException('The operation timed out.', 'TimeoutError');
    const fetchMock = mockFetch({ answer: [timeout], fallback: [{}] });
    const generation = await GenerationService.reply(prompt);

    assert.equal(fetchMock.mock.callCount(), 2);
    assert.equal(generation.model, fallback!.model);

  });

  it('throws the last error when every endpoint fails', async () => {

    mockFetch({});

    await assert.rejects(GenerationService.reply(prompt), /returned HTTP 500/u);

  });

});

describe('parseRetrieveRequest', () => {

  it('reads the movie, year and section', () => {

    const request = parseRetrieveRequest('<retrieve movie="Dune" year="1984" section="Plot"/>');

    assert.deepEqual(request, { movie: 'Dune', year: 1984, section: 'Plot' });

  });

  it('leaves out a missing year and section', () => {

    assert.deepEqual(parseRetrieveRequest('<retrieve movie="Inception"/>'), { movie: 'Inception', year: null, section: null });

  });

  it('returns null without a tag or a movie', () => {

    assert.equal(parseRetrieveRequest('Inception was directed by Christopher Nolan.'), null);
    assert.equal(parseRetrieveRequest('<retrieve year="2010"/>'), null);

  });

});
