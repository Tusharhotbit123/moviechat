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

type Completion = { choices?: Array<{ message?: { content?: string | null }; finish_reason?: string | null }> };

/** Reasoning models can think for well over a minute before answering. */
const TIMEOUT_MS = 120_000;

/**
 * The only LLM code in the service. Every provider speaks the OpenAI chat-completions protocol; everything that differs
 * lives in `profile` (URL, auth, request fields) and `standardize` (reply quirks), so the pipeline always sends the
 * same request and gets back the same plain text whichever provider is configured.
 */
export class LlmClient {

  /** The answer model, then the optional fallback. */
  static endpoints(): LlmEndpoint[] {

    return [
      LlmClient.profile(env.ANSWER_PROVIDER, env.ANSWER_MODEL),
      ...(env.ANSWER_FALLBACK_PROVIDER && env.ANSWER_FALLBACK_MODEL
        ? [LlmClient.profile(env.ANSWER_FALLBACK_PROVIDER, env.ANSWER_FALLBACK_MODEL)]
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
        ...endpoint.extraBody,
      }),
      signal: request.signal
        ? AbortSignal.any([request.signal, AbortSignal.timeout(TIMEOUT_MS)])
        : AbortSignal.timeout(TIMEOUT_MS),
    });
    const latencyMs = Math.round(performance.now() - startedAt);
    if (!response.ok) {

      const body = (await response.text()).slice(0, 500);
      logger.warn({ provider: endpoint.provider, status: response.status, latencyMs }, 'LLM request failed');
      throw new Error(`${endpoint.provider} returned HTTP ${response.status}: ${body}`);

    }
    const [choice] = ((await response.json()) as Completion).choices ?? [];
    const content = LlmClient.standardize(choice?.message?.content ?? '');
    logger.info({ provider: endpoint.provider, model: endpoint.model, latencyMs, finish: choice?.finish_reason }, 'LLM request completed');
    if (!content)
      throw new Error(choice?.finish_reason === 'length'
        ? `${endpoint.provider} spent the whole reply budget (${request.maxTokens} tokens) before answering`
        : `${endpoint.provider} returned an empty reply`);

    return content;

  }

  /**
   * One reply, whatever the provider: reasoning blocks some models inline (`<think>…</think>`) are dropped, and gpt-oss's
   * own citations ("【4】", "【4†L1-L3】") become the "[4]" labels the prompt asks for.
   */
  static standardize(content: string): string {

    return content
      .replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/giu, '')
      .replace(/【([^】†\n]{1,40})(?:†[^】\n]*)?】/gu, '[$1]')
      .trim();

  }

  /** Everything provider-specific about a request: URL, auth header and extra body fields (reasoning effort). */
  private static profile(provider: LlmEndpoint['provider'], model: string): LlmEndpoint {

    const url = (base: string) => `${base.replace(/\/+$/u, '')}/chat/completions`;
    const reasoning = model.includes('openai/gpt-oss') ? { reasoning_effort: 'low' } : {};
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
          extraBody: reasoning,
        };
      case 'sarvam':
        return {
          provider,
          model,
          url: url(env.SARVAM_BASE_URL),
          headers: {
            'api-subscription-key': LlmClient.required(env.SARVAM_API_KEY, 'SARVAM_API_KEY'),
          },
          extraBody: { ...reasoning, reasoning_effort: env.SARVAM_REASONING_EFFORT },
        };
      case 'groq':
        return {
          provider,
          model,
          url: url(env.GROQ_BASE_URL),
          headers: {
            authorization: `Bearer ${LlmClient.required(env.GROQ_API_KEY, 'GROQ_API_KEY')}`,
          },
          extraBody: reasoning,
        };
    }

  }

  private static required(value: string | undefined, name: string): string {

    if (!value) throw new Error(`${name} is required for the configured LLM provider`);

    return value;

  }

}
