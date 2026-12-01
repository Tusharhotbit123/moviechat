import { env } from '@/config';

type ChatMessage = Readonly<{ role: 'system' | 'user' | 'assistant'; content: string }>;
type Provider = 'cloudflare' | 'sarvam' | 'groq';
type Completion = { choices?: Array<{ message?: { content?: string | null }; finish_reason?: string | null }> };

export type LlmEndpoint = Readonly<{
  provider: Provider;
  model: string;
  url: string;
  headers: Readonly<Record<string, string>>;
  extraBody: Readonly<Record<string, unknown>>;
}>;

export type LlmReply = Readonly<{ text: string; finishReason: 'stop' | 'length' }>;

const TIMEOUT_MS = 120_000;

export class LlmClient {

  static readonly answer = LlmClient.profile(env.ANSWER_PROVIDER, env.ANSWER_MODEL);

  static readonly fallback = env.ANSWER_FALLBACK_PROVIDER && env.ANSWER_FALLBACK_MODEL
    ? LlmClient.profile(env.ANSWER_FALLBACK_PROVIDER, env.ANSWER_FALLBACK_MODEL)
    : undefined;

  private static standardize(content: string): string {

    return content.replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/giu, '').trim();

  }

  private static profile(provider: Provider, model: string): LlmEndpoint {

    const [base, headers]: [string, Record<string, string>] = provider === 'cloudflare'
      ? [
          env.CLOUDFLARE_BASE_URL.replace('{account_id}', LlmClient.required(env.CLOUDFLARE_ACCOUNT_ID, 'CLOUDFLARE_ACCOUNT_ID')),
          { authorization: `Bearer ${LlmClient.required(env.CLOUDFLARE_API_TOKEN, 'CLOUDFLARE_API_TOKEN')}` },
        ]
      : provider === 'sarvam'
        ? [env.SARVAM_BASE_URL, { 'api-subscription-key': LlmClient.required(env.SARVAM_API_KEY, 'SARVAM_API_KEY') }]
        : [env.GROQ_BASE_URL, { authorization: `Bearer ${LlmClient.required(env.GROQ_API_KEY, 'GROQ_API_KEY')}` }];
    const reasoning = provider === 'sarvam' ? env.SARVAM_REASONING_EFFORT : model.includes('openai/gpt-oss') ? 'low' : undefined;

    return {
      provider,
      model,
      url: `${base.replace(/\/+$/u, '')}/chat/completions`,
      headers,
      extraBody: reasoning ? { reasoning_effort: reasoning } : {},
    };

  }

  private static required(value: string | undefined, name: string): string {

    if (!value) throw new Error(`${name} is required for the configured LLM provider`);

    return value;

  }

  static async chat(endpoint: LlmEndpoint, messages: readonly ChatMessage[], maxTokens: number): Promise<LlmReply> {

    const body = { model: endpoint.model, messages, temperature: 0, max_tokens: maxTokens, ...endpoint.extraBody };
    const response = await fetch(endpoint.url, {
      method: 'POST',
      headers: { ...endpoint.headers, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (!response.ok) throw new Error(`${endpoint.provider} returned HTTP ${response.status}: ${(await response.text()).slice(0, 500)}`);

    const [choice] = ((await response.json()) as Completion).choices ?? [];
    const text = LlmClient.standardize(choice?.message?.content ?? '');
    const finishReason = choice?.finish_reason === 'length' ? 'length' : 'stop';

    if (!text) throw new Error(`${endpoint.provider} returned an empty reply${finishReason === 'length' ? ` (hit the ${maxTokens}-token limit)` : ''}`);

    return { text, finishReason };

  }

}
