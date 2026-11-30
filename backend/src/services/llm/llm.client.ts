import { env } from '@/config';
import { logger } from '@/config/logger';

export type ChatMessage = Readonly<{
  role: 'system' | 'user' | 'assistant';
  content: string;
}>;

/** One configured model: where to send OpenAI-style chat requests and how to authenticate. */
export type LlmEndpoint = Readonly<{
  provider: 'cloudflare' | 'sarvam' | 'groq';
  model: string;
  url: string;
  headers: Readonly<Record<string, string>>;
  /** Provider-specific request fields, e.g. a reasoning effort. */
  extraBody: Readonly<Record<string, unknown>>;
}>;

export type LlmChatRequest = Readonly<{
  messages: readonly ChatMessage[];
  temperature: number;
  maxTokens: number;
  signal?: AbortSignal;
}>;

type Completion = { choices?: Array<{ message?: { content?: string | null } }> };

/** Reasoning models can think for well over a minute before answering. */
const TIMEOUT_MS = 120_000;

/**
 * The only LLM code in the service. Cloudflare Workers AI, Sarvam and Groq
 * all speak the OpenAI chat-completions protocol; they differ only in URL,
 * auth header and a couple of request fields, set from env below.
 */
export class LlmClient {
  /** The answer model, then the optional fallback. */
  static endpoints(): LlmEndpoint[] {
    return [
      LlmClient.endpoint(env.ANSWER_PROVIDER, env.ANSWER_MODEL),
      ...(env.ANSWER_FALLBACK_PROVIDER && env.ANSWER_FALLBACK_MODEL
        ? [LlmClient.endpoint(env.ANSWER_FALLBACK_PROVIDER, env.ANSWER_FALLBACK_MODEL)]
        : []),
    ];
  }

  /** Sends one chat request; throws on an HTTP error or an empty reply, so the caller can fall back. */
  static async chat(endpoint: LlmEndpoint, request: LlmChatRequest): Promise<string> {
    const startedAt = performance.now();
    const response = await fetch(endpoint.url, {
      method: 'POST',
      headers: { ...endpoint.headers, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: endpoint.model,
        messages: request.messages,
        temperature: request.temperature,
        max_tokens: request.maxTokens,
        // gpt-oss models reason first; low effort keeps that short.
        ...(endpoint.model.includes('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}),
        ...endpoint.extraBody,
      }),
      signal: request.signal
        ? AbortSignal.any([request.signal, AbortSignal.timeout(TIMEOUT_MS)])
        : AbortSignal.timeout(TIMEOUT_MS),
    });
    const latencyMs = Math.round(performance.now() - startedAt);
    if (!response.ok) {
      const body = (await response.text()).slice(0, 500);
      logger.warn(
        { provider: endpoint.provider, status: response.status, latencyMs },
        'LLM request failed',
      );
      throw new Error(`${endpoint.provider} returned HTTP ${response.status}: ${body}`);
    }
    const completion = (await response.json()) as Completion;
    const content = completion.choices?.[0]?.message?.content?.trim() ?? '';
    logger.info(
      { provider: endpoint.provider, model: endpoint.model, latencyMs },
      'LLM request completed',
    );
    if (!content) throw new Error(`${endpoint.provider} returned an empty reply`);

    return content;
  }

  private static endpoint(provider: LlmEndpoint['provider'], model: string): LlmEndpoint {
    const url = (base: string) => `${base.replace(/\/+$/u, '')}/chat/completions`;
    switch (provider) {
      case 'cloudflare':
        return {
          provider,
          model,
          url: url(
            env.CLOUDFLARE_BASE_URL.replace(
              '{account_id}',
              LlmClient.required(env.CLOUDFLARE_ACCOUNT_ID, 'CLOUDFLARE_ACCOUNT_ID'),
            ),
          ),
          headers: {
            authorization: `Bearer ${LlmClient.required(env.CLOUDFLARE_API_TOKEN, 'CLOUDFLARE_API_TOKEN')}`,
          },
          extraBody: {},
        };
      case 'sarvam':
        return {
          provider,
          model,
          url: url(env.SARVAM_BASE_URL),
          headers: {
            'api-subscription-key': LlmClient.required(
              env.SARVAM_API_KEY,
              'SARVAM_API_KEY',
            ),
          },
          extraBody: { reasoning_effort: env.SARVAM_REASONING_EFFORT },
        };
      case 'groq':
        return {
          provider,
          model,
          url: url(env.GROQ_BASE_URL),
          headers: {
            authorization: `Bearer ${LlmClient.required(env.GROQ_API_KEY, 'GROQ_API_KEY')}`,
          },
          extraBody: {},
        };
    }
  }

  private static required(value: string | undefined, name: string): string {
    if (!value) throw new Error(`${name} is required for the configured LLM provider`);

    return value;
  }
}
