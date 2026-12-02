import { setTimeout as sleep } from 'node:timers/promises';
import { env } from '@/config';
import { logger } from '@/config/logger';
import type { Prompt } from '@/services/chat/3PromptAssembly/index.js';

const TIMEOUT_MS = 120_000;
const RETRIES = 1;
const MAX_RETRY_WAIT_MS = 5_000;
const THINKING = /<(think|thinking|reasoning)>[\s\S]*?<\/\1>/giu;

type Endpoint = Readonly<{ url: string; apiKey: string; model: string }>;
type Messages = readonly Readonly<{ role: 'system' | 'user' | 'assistant'; content: string }>[];
type Choice = { message?: { content?: string | null }; finish_reason?: string | null };
type Completion = { choices?: Choice[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };

export type Generation = Readonly<{
  text: string;
  model: string;
  durationMs: number;
  finishReason: 'stop' | 'length';
  usage?: Readonly<{ input: number; output: number }>;
}>;

export class GenerationService {

  static readonly endpoints: readonly Endpoint[] = [
    { url: env.ANSWER_URL, apiKey: env.ANSWER_API_KEY, model: env.ANSWER_MODEL },
    ...GenerationService.fallback(),
  ];

  private static fallback(): Endpoint[] {

    const { FALLBACK_URL: url, FALLBACK_API_KEY: apiKey, FALLBACK_MODEL: model } = env;
    const set = [url, apiKey, model].filter(Boolean).length;
    if (set > 0 && set < 3) throw new Error('FALLBACK_URL, FALLBACK_API_KEY and FALLBACK_MODEL must be set together');
    const endpoints = url && apiKey && model ? [{ url, apiKey, model }] : [];

    return endpoints;

  }

  private static retryWait(response: Response | null): number {

    const retryAfter = Number(response?.headers.get('retry-after') ?? Number.NaN);
    const wait = Number.isFinite(retryAfter) ? retryAfter * 1_000 : 1_000 + Math.random() * 500;
    const capped = Math.min(Math.max(0, wait), MAX_RETRY_WAIT_MS);

    return capped;

  }

  private static async send(endpoint: Endpoint, messages: Messages): Promise<Response> {

    const body = {
      model: endpoint.model,
      messages,
      temperature: 0,
      max_tokens: env.ANSWER_MAX_TOKENS,
      ...(env.REASONING_EFFORT ? { reasoning_effort: env.REASONING_EFFORT } : {}),
    };
    const response = await fetch(`${endpoint.url.replace(/\/+$/u, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'authorization': `Bearer ${endpoint.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    return response;

  }

  private static async complete(endpoint: Endpoint, messages: Messages): Promise<Generation> {

    const startedAt = performance.now();
    for (let attempt = 0; ; attempt++) {

      const response = await GenerationService.send(endpoint, messages).catch((error: unknown) => {

        const timedOut = error instanceof Error && error.name === 'TimeoutError';
        if (timedOut || attempt >= RETRIES) throw error;

        return null;

      });
      const retryable = !response || response.status === 429 || response.status >= 500;

      if (response?.ok) {

        const completion = (await response.json()) as Completion;
        const [choice] = completion.choices ?? [];
        const text = (choice?.message?.content ?? '').replace(THINKING, '').trim();
        const finishReason = choice?.finish_reason === 'length' ? 'length' : 'stop';
        if (!text) throw new Error(`${endpoint.model} returned an empty reply (finish reason: ${finishReason})`);
        const { prompt_tokens: input, completion_tokens: output } = completion.usage ?? {};
        const usage = input !== undefined && output !== undefined ? { usage: { input, output } } : {};
        const durationMs = performance.now() - startedAt;
        const generation: Generation = { text, model: endpoint.model, durationMs, finishReason, ...usage };

        return generation;

      }

      if (!retryable || attempt >= RETRIES)
        throw new Error(`${endpoint.model} returned HTTP ${response?.status}: ${(await response?.text())?.slice(0, 500)}`);
      await sleep(GenerationService.retryWait(response));

    }

  }

  static async reply(prompt: Prompt): Promise<Generation> {

    const messages: Messages = [
      { role: 'system', content: prompt.systemPrompt },
      ...prompt.history,
      { role: 'user', content: prompt.userPrompt },
    ];

    let lastError: unknown;

    for (const endpoint of GenerationService.endpoints) {

      try {

        const generation = await GenerationService.complete(endpoint, messages);

        const { model, durationMs, finishReason, usage } = generation;

        logger.info({ model, durationMs: Math.round(durationMs), finishReason, usage }, 'LLM reply');

        return generation;

      } catch (error) {

        logger.warn({ error, model: endpoint.model }, 'LLM request failed');

        lastError = error;

      }

    }

    throw lastError;

  }

}
