import type { ChatMessage } from '@/interfaces/chat';
import type { LLMGateway, LlmChatRequest } from '@/interfaces/llm';
import { estimatePromptTokens, parseSse, request } from './http-client.js';
import { plannerProviderError, providerError } from './gateway-errors.js';

interface GeminiOptions {
  model: string;
  apiKey: string;
}

interface GeminiResponse {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }> };
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
}

const endpoint = (options: GeminiOptions, operation: string) =>
  `https://generativelanguage.googleapis.com/v1beta/models/${
    encodeURIComponent(options.model)
  }:${operation}?key=${encodeURIComponent(options.apiKey)}`;

const mapMessages = (messages: ChatMessage[]) => {
  const system = messages
    .filter(({ role }) => role === 'system')
    .map(({ content }) => content)
    .join('\n\n');
  const contents = messages
    .filter(({ role }) => role !== 'system')
    .map(({ role, content }) => ({
      role: role === 'assistant' ? 'model' : 'user',
      parts: [{ text: content }],
    }));

  return {
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    contents,
  };
};

const body = (input: LlmChatRequest, structured = false) => ({
  ...mapMessages(input.messages),
  generationConfig: {
    temperature: input.temperature ?? (structured ? 0 : 0.2),
    ...(input.maxTokens ? { maxOutputTokens: input.maxTokens } : {}),
    ...(structured ? { responseMimeType: 'application/json' } : {}),
  },
});

const rawContent = (response: GeminiResponse): string =>
  response.candidates?.[0]?.content?.parts
    ?.map(({ text }) => text ?? '')
    .join('') ?? '';

const content = (response: GeminiResponse): string => rawContent(response).trim();

const complete = async (
  options: GeminiOptions,
  input: LlmChatRequest,
  structured = false,
  timeoutMs?: number,
  operation: 'planner' | 'answer' = 'answer',
): Promise<GeminiResponse> => {
  const response = await request(endpoint(options, 'generateContent'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body(input, structured)),
  }, timeoutMs, {
    provider: 'gemini',
    model: options.model,
    operation,
    promptTokenEstimate: estimatePromptTokens(input.messages),
    ...(input.maxTokens !== undefined
      ? { completionTokenLimit: input.maxTokens } : {}),
  });

  return response.json() as Promise<GeminiResponse>;
};

export const createGeminiGateway = (options: GeminiOptions): LLMGateway => {
  const chat = async (input: LlmChatRequest, structured = false) => {
    try {
      return content(await complete(options, input, structured));
    } catch (error) {
      throw providerError('gemini', structured ? 'structured request' : 'request', error);
    }
  };

  return {
    name: 'gemini',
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
        const response = await request(
          `${endpoint(options, 'streamGenerateContent')}&alt=sse`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body(input)),
          },
          undefined,
          {
            provider: 'gemini',
            model: options.model,
            operation: 'answer',
            promptTokenEstimate: estimatePromptTokens(input.messages),
            ...(input.maxTokens !== undefined
              ? { completionTokenLimit: input.maxTokens } : {}),
          },
        );
        for await (const data of parseSse(response)) {
          const token = rawContent(JSON.parse(data) as GeminiResponse);
          if (token) yield token;
        }
      } catch (error) {
        throw providerError('gemini', 'streaming', error);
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
          content: content(result),
          usage: {
            ...(result.usageMetadata?.promptTokenCount !== undefined
              ? { promptTokens: result.usageMetadata.promptTokenCount } : {}),
            ...(result.usageMetadata?.candidatesTokenCount !== undefined
              ? { completionTokens: result.usageMetadata.candidatesTokenCount } : {}),
            ...(result.usageMetadata?.totalTokenCount !== undefined
              ? { totalTokens: result.usageMetadata.totalTokenCount } : {}),
          },
        };
      } catch (error) {
        throw plannerProviderError('gemini', error);
      }
    },
  };
};
