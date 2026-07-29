import type {
  LLMGateway,
  LLMProvider,
  LlmChatRequest,
} from '@/interfaces/llm';
import { estimatePromptTokens, parseSse, request } from './http-client.js';
import { plannerProviderError, providerError } from './gateway-errors.js';

interface OpenAiCompatibleOptions {
  provider: Extract<LLMProvider, 'groq' | 'openrouter'>;
  model: string;
  apiKey: string;
  baseUrl: string;
}

interface Completion {
  choices?: Array<{ message?: { content?: string } }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

const endpoint = (baseUrl: string) =>
  `${baseUrl.replace(/\/+$/, '')}/chat/completions`;

const payload = (
  model: string,
  input: LlmChatRequest,
  structured = false,
  stream = false,
) => ({
  model,
  messages: input.messages,
  temperature: input.temperature ?? (structured ? 0 : 0.2),
  ...(input.maxTokens ? { max_tokens: input.maxTokens } : {}),
  ...(structured ? { response_format: { type: 'json_object' } } : {}),
  ...(stream ? { stream: true } : {}),
});

const headers = (apiKey: string) => ({
  authorization: `Bearer ${apiKey}`,
  'content-type': 'application/json',
});

const complete = async (
  options: OpenAiCompatibleOptions,
  input: LlmChatRequest,
  structured = false,
  timeoutMs?: number,
  operation: 'planner' | 'answer' = 'answer',
): Promise<Completion> => {
  const response = await request(
    endpoint(options.baseUrl),
    {
      method: 'POST',
      headers: headers(options.apiKey),
      body: JSON.stringify(payload(options.model, input, structured)),
    },
    timeoutMs,
    {
      provider: options.provider,
      model: options.model,
      operation,
      promptTokenEstimate: estimatePromptTokens(input.messages),
      ...(input.maxTokens !== undefined
        ? { completionTokenLimit: input.maxTokens } : {}),
    },
  );

  return response.json() as Promise<Completion>;
};

export const createOpenAiCompatibleGateway = (
  options: OpenAiCompatibleOptions,
): LLMGateway => {
  const chat = async (input: LlmChatRequest, structured = false) => {
    try {
      const result = await complete(options, input, structured);

      return result.choices?.[0]?.message?.content?.trim() ?? '';
    } catch (error) {
      throw providerError(options.provider, structured ? 'structured request' : 'request', error);
    }
  };

  return {
    name: options.provider,
    model: options.model,
    plannerModel: options.model,
    chatModel: options.model,
    initialize: async () => undefined,
    generate: ({ prompt, ...generation }) =>
      chat({ messages: [{ role: 'user', content: prompt }], ...generation }),
    chat: (input) => chat(input),
    structuredChat: (input) => chat(input, true),
    stream: async function* (input) {
      try {
        const response = await request(endpoint(options.baseUrl), {
          method: 'POST',
          headers: headers(options.apiKey),
          body: JSON.stringify(payload(options.model, input, false, true)),
        }, undefined, {
          provider: options.provider,
          model: options.model,
          operation: 'answer',
          promptTokenEstimate: estimatePromptTokens(input.messages),
          ...(input.maxTokens !== undefined
            ? { completionTokenLimit: input.maxTokens } : {}),
        });
        for await (const data of parseSse(response)) {
          const event = JSON.parse(data) as {
            choices?: Array<{ delta?: { content?: string } }>;
          };
          const token = event.choices?.[0]?.delta?.content;
          if (token) yield token;
        }
      } catch (error) {
        throw providerError(options.provider, 'streaming', error);
      }
    },
    jsonChat: async ({ messages, maxTokens, timeoutMs }) => {
      try {
        const result = await complete(
          options,
          { messages, maxTokens, temperature: 0 },
          true,
          timeoutMs,
          'planner',
        );

        return {
          content: result.choices?.[0]?.message?.content?.trim() ?? '',
          usage: {
            ...(result.usage?.prompt_tokens !== undefined
              ? { promptTokens: result.usage.prompt_tokens } : {}),
            ...(result.usage?.completion_tokens !== undefined
              ? { completionTokens: result.usage.completion_tokens } : {}),
            ...(result.usage?.total_tokens !== undefined
              ? { totalTokens: result.usage.total_tokens } : {}),
          },
        };
      } catch (error) {
        throw plannerProviderError(options.provider, error);
      }
    },
  };
};
