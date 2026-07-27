import Groq, { APIConnectionError, APIConnectionTimeoutError, APIError } from 'groq-sdk';
import { env } from '@/config/env.js';
import { InternalServerException, QueryPlannerError } from '@/exceptions';
import type {
  LlmChatRequest,
  LlmGenerateRequest,
  LLMGateway,
} from '@/interfaces/llm';

let client: Groq | undefined;
const getClient = () => {
  client ??= new Groq({ apiKey: env.GROQ_API_KEY!, baseURL: 'https://api.groq.com' });

  return client;
};
const model = env.GROQ_CHAT_MODEL;

export const GroqGateway: LLMGateway = {
  name: 'Groq',
  plannerModel: env.GROQ_PLANNER_MODEL,
  chatModel: env.GROQ_CHAT_MODEL,
  initialize: async () => { getClient(); },
  generate: ({ prompt, ...options }: LlmGenerateRequest) =>
    GroqGateway.chat({ messages: [{ role: 'user', content: prompt }], ...options }),
  
  chat: async ({ messages, temperature = 0.2, maxTokens }: LlmChatRequest) => {
    try {
      const result = await getClient().chat.completions.create({
        model,
        messages,
        temperature,
        ...(maxTokens ? { max_tokens: maxTokens } : {}),
      });

      return result.choices[0]?.message.content?.trim() ?? '';
    } catch (error) {
      throw new InternalServerException(
        `Groq request failed: ${error instanceof Error ? error.message : 'unknown provider error'}`,
      );
    }
  },

  structuredChat: async ({ messages, temperature = 0, maxTokens }: LlmChatRequest) => {
    try {
      const result = await getClient().chat.completions.create({
        model,
        messages,
        temperature,
        response_format: { type: 'json_object' },
        ...(maxTokens ? { max_tokens: maxTokens } : {}),
      });

      return result.choices[0]?.message.content?.trim() ?? '';
    } catch (error) {
      throw new InternalServerException(
        `Groq structured request failed: ${
          error instanceof Error ? error.message : 'unknown provider error'
        }`,
      );
    }
  },

  stream: async function* ({ messages, temperature = 0.3, maxTokens }: LlmChatRequest) {
    try {
      const output = await getClient().chat.completions.create({
        model,
        messages,
        stream: true,
        temperature,
        ...(maxTokens ? { max_tokens: maxTokens } : {}),
      });
      for await (const event of output) {
        const token = event.choices[0]?.delta.content;
        if (token) yield token;
      }
    } catch (error) {
      throw new InternalServerException(
        `Groq streaming failed: ${error instanceof Error ? error.message : 'unknown provider error'}`,
      );
    }
  },

  jsonChat: async ({ messages, maxTokens, timeoutMs }) => {
    try {
      const result = await getClient().chat.completions.create(
        {
          model: env.GROQ_PLANNER_MODEL,
          messages,
          temperature: 0,
          max_tokens: maxTokens,
          response_format: { type: 'json_object' },
        },
        { timeout: timeoutMs },
      );

      return {
        content: result.choices[0]?.message.content?.trim() ?? '',
        usage: {
          ...(result.usage?.prompt_tokens !== undefined
            ? { promptTokens: result.usage.prompt_tokens }
            : {}),
          ...(result.usage?.completion_tokens !== undefined
            ? { completionTokens: result.usage.completion_tokens }
            : {}),
          ...(result.usage?.total_tokens !== undefined
            ? { totalTokens: result.usage.total_tokens }
            : {}),
        },
      };
    } catch (error) {
      const timedOut = error instanceof APIConnectionTimeoutError;
      const status: number | undefined =
        error instanceof APIError && typeof error.status === 'number' ? error.status : undefined;
      const retryable =
        error instanceof APIConnectionError || status === 429 || (status !== undefined && status >= 500);
      throw new QueryPlannerError(
        timedOut
          ? 'PLANNER_TIMEOUT'
          : status !== undefined
            ? 'PLANNER_HTTP_ERROR'
            : 'PLANNER_NETWORK_ERROR',
        timedOut
          ? 'Groq planner timed out'
          : status !== undefined
            ? `Groq planner request failed with status ${status}`
            : 'Groq planner network failure',
        retryable,
        { cause: error },
      );
    }
  },
};
