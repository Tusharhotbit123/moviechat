import type { LLMGateway, LLMProvider, LlmChatRequest } from '@/interfaces/llm';
import { estimatePromptTokens, parseSse, request } from './http-client.js';
import { providerError } from './gateway-errors.js';

interface OpenAiCompatibleOptions {
  provider: Extract<
    LLMProvider,
    'groq' | 'openrouter' | 'mistral' | 'sarvam' | 'cloudflare'
  >;
  model: string;
  apiKey: string;
  baseUrl: string;
  /** How the key is sent: an Authorization bearer token (default) or Sarvam's own header. */
  authHeader?: 'bearer' | 'api-subscription-key';
  /** Provider-specific request fields, e.g. a reasoning effort. */
  extraBody?: Readonly<Record<string, unknown>>;
  /** HTTP timeout per attempt; defaults to the shared client's 30 s. */
  timeoutMs?: number;
}

interface Completion {
  choices?: Array<{ message?: { content?: string } }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

const endpoint = (baseUrl: string) => `${baseUrl.replace(/\/+$/, '')}/chat/completions`;

const payload = (
  options: OpenAiCompatibleOptions,
  input: LlmChatRequest,
  stream = false,
) => ({
  model: options.model,
  messages: input.messages,
  temperature: input.temperature ?? 0.2,
  ...(input.maxTokens ? { max_tokens: input.maxTokens } : {}),
  // gpt-oss models reason before answering; low effort keeps that to tens of
  // tokens, which matters on free tiers with per-minute token limits.
  // ("openai/gpt-oss-120b" on Groq, "@cf/openai/gpt-oss-120b" on Cloudflare.)
  ...(options.model.includes('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}),
  ...options.extraBody,
  ...(stream ? { stream: true } : {}),
});

const headers = (options: OpenAiCompatibleOptions) => ({
  ...(options.authHeader === 'api-subscription-key'
    ? { 'api-subscription-key': options.apiKey }
    : { authorization: `Bearer ${options.apiKey}` }),
  'content-type': 'application/json',
});

const compatibleProviderError = (
  options: OpenAiCompatibleOptions,
  operation: string,
  error: unknown,
) => {
  const safeError =
    error instanceof Error
      ? new Error(error.message.split(options.apiKey).join('[REDACTED]'), {
          cause: error,
        })
      : error;

  return providerError(options.provider, operation, safeError);
};

const complete = async (
  options: OpenAiCompatibleOptions,
  input: LlmChatRequest,
): Promise<Completion> => {
  const response = await request(
    endpoint(options.baseUrl),
    {
      method: 'POST',
      headers: headers(options),
      body: JSON.stringify(payload(options, input)),
    },
    options.timeoutMs,
    {
      provider: options.provider,
      model: options.model,
      operation: 'answer',
      promptTokenEstimate: estimatePromptTokens(input.messages),
      ...(input.maxTokens !== undefined ? { completionTokenLimit: input.maxTokens } : {}),
    },
  );

  return response.json() as Promise<Completion>;
};

export const createOpenAiCompatibleGateway = (
  options: OpenAiCompatibleOptions,
): LLMGateway => {
  const chat = async (input: LlmChatRequest) => {
    try {
      const result = await complete(options, input);

      return result.choices?.[0]?.message?.content?.trim() ?? '';
    } catch (error) {
      throw compatibleProviderError(options, 'request', error);
    }
  };

  return {
    name: options.provider,
    model: options.model,
    initialize: async () => undefined,
    chat: (input) => chat(input),
    stream: async function* (input) {
      try {
        const response = await request(
          endpoint(options.baseUrl),
          {
            method: 'POST',
            headers: headers(options),
            body: JSON.stringify(payload(options, input, true)),
          },
          options.timeoutMs,
          {
            provider: options.provider,
            model: options.model,
            operation: 'answer',
            promptTokenEstimate: estimatePromptTokens(input.messages),
            ...(input.maxTokens !== undefined
              ? { completionTokenLimit: input.maxTokens }
              : {}),
          },
        );
        for await (const data of parseSse(response)) {
          const event = JSON.parse(data) as {
            choices?: Array<{ delta?: { content?: string } }>;
          };
          const token = event.choices?.[0]?.delta?.content;
          if (token) yield token;
        }
      } catch (error) {
        throw compatibleProviderError(options, 'streaming', error);
      }
    },
  };
};
