import type { ChatMessage } from '@/interfaces/chat';
import type { LLMGateway, LlmChatRequest } from '@/interfaces/llm';
import { estimatePromptTokens, parseSse, request } from './http-client.js';
import { providerError } from './gateway-errors.js';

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
  `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    options.model,
  )}:${operation}?key=${encodeURIComponent(options.apiKey)}`;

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

const body = (input: LlmChatRequest) => ({
  ...mapMessages(input.messages),
  generationConfig: {
    temperature: input.temperature ?? 0.2,
    ...(input.maxTokens ? { maxOutputTokens: input.maxTokens } : {}),
  },
});

const rawContent = (response: GeminiResponse): string =>
  response.candidates?.[0]?.content?.parts?.map(({ text }) => text ?? '').join('') ?? '';

const content = (response: GeminiResponse): string => rawContent(response).trim();

const complete = async (
  options: GeminiOptions,
  input: LlmChatRequest,
): Promise<GeminiResponse> => {
  const response = await request(
    endpoint(options, 'generateContent'),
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
      ...(input.maxTokens !== undefined ? { completionTokenLimit: input.maxTokens } : {}),
    },
  );

  return response.json() as Promise<GeminiResponse>;
};

export const createGeminiGateway = (options: GeminiOptions): LLMGateway => {
  const chat = async (input: LlmChatRequest) => {
    try {
      return content(await complete(options, input));
    } catch (error) {
      throw providerError('gemini', 'request', error);
    }
  };

  return {
    name: 'gemini',
    model: options.model,
    initialize: async () => undefined,
    chat: (input) => chat(input),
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
              ? { completionTokenLimit: input.maxTokens }
              : {}),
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
  };
};
