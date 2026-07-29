import type { LLMGateway, LlmChatRequest } from '@/interfaces/llm';
import { QueryPlannerError } from '@/exceptions';
import { logger } from '@/logger';
import {
  estimatePromptTokens,
  parseNdjson,
  request,
} from './http-client.js';
import {
  isProviderHttpError,
  plannerProviderError,
  providerError,
} from './gateway-errors.js';

interface OllamaOptions {
  model: string;
  baseUrl: string;
  plannerTimeoutMs?: number;
  answerTimeoutMs?: number;
  healthTimeoutMs?: number;
  readinessTimeoutMs?: number;
  keepAlive?: string;
  contextLength?: number;
}

interface OllamaResponse {
  message?: { content?: string };
  prompt_eval_count?: number;
  eval_count?: number;
  total_duration?: number;
  load_duration?: number;
  prompt_eval_duration?: number;
  eval_duration?: number;
}

interface OllamaTagsResponse {
  models?: Array<{ name?: string; model?: string }>;
}

const unavailableMessage = `Ollama server is not running.
Start it using:

ollama serve`;

const endpoint = (baseUrl: string, path: string) =>
  `${baseUrl.replace(/\/+$/, '')}${path}`;

const isUnavailable = (error: unknown): boolean =>
  error instanceof TypeError
  || (error instanceof Error
    && /ECONNREFUSED|fetch failed|network/i.test(`${error.message} ${String(error.cause ?? '')}`));

const ollamaError = (
  operation: string,
  error: unknown,
  timeoutMs?: number,
  model?: string,
): Error =>
  isUnavailable(error)
    ? new Error(unavailableMessage)
    : providerError(
      'ollama',
      operation,
      isProviderHttpError(error) && error.timedOut && timeoutMs
        ? new Error(
          `request timed out after ${timeoutMs}ms${
            model ? `; model=${model}` : ''
          }; verify Ollama capacity, model load time, and prompt size`,
          { cause: error },
        )
        : error,
    );

const answerSchema = {
  type: 'object',
  properties: {
    answer: { type: 'string' },
    mentionedMovieIds: { type: 'array', items: { type: 'string' } },
    recommendedMovieIds: { type: 'array', items: { type: 'string' } },
    citations: { type: 'array', items: { type: 'string' } },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
  },
  required: [
    'answer',
    'mentionedMovieIds',
    'recommendedMovieIds',
    'citations',
    'confidence',
  ],
  additionalProperties: false,
} as const;

const plannerSchema = {
  type: 'object',
  properties: {
    intent: { type: 'string' },
    requestedEntities: { type: 'array', items: { type: 'string' } },
    requestedEvidence: { type: 'array', items: { type: 'string' } },
    constraints: {
      type: 'object',
      properties: {
        filters: { type: 'object' },
        limit: { type: 'integer', minimum: 1 },
      },
      required: ['filters'],
      additionalProperties: false,
    },
    comparisonTargets: { type: 'array', items: { type: 'string' } },
    followUpReferences: { type: 'array', items: { type: 'string' } },
    aggregation: {
      anyOf: [
        { type: 'null' },
        {
          type: 'object',
          properties: {
            type: { enum: ['COUNT', 'GROUP_BY'] },
            field: { type: 'string' },
          },
          required: ['type'],
          additionalProperties: false,
        },
      ],
    },
    sorting: {
      anyOf: [
        { type: 'null' },
        {
          type: 'object',
          properties: {
            field: { type: 'string' },
            direction: { enum: ['asc', 'desc'] },
          },
          required: ['field', 'direction'],
          additionalProperties: false,
        },
      ],
    },
    needsClarification: { type: 'boolean' },
    rewrittenQuery: { type: 'string' },
  },
  required: [
    'intent',
    'requestedEntities',
    'requestedEvidence',
    'constraints',
    'comparisonTargets',
    'followUpReferences',
    'aggregation',
    'sorting',
    'needsClarification',
    'rewrittenQuery',
  ],
  additionalProperties: false,
} as const;

const payload = (
  options: OllamaOptions,
  input: LlmChatRequest,
  format?: 'json' | Record<string, unknown>,
  stream = false,
) => ({
  model: options.model,
  messages: input.messages,
  stream,
  ...(format ? { format } : {}),
  ...(options.keepAlive ? { keep_alive: options.keepAlive } : {}),
  options: {
    temperature: input.temperature ?? (format ? 0 : 0.2),
    ...(input.maxTokens ? { num_predict: input.maxTokens } : {}),
    ...(options.contextLength ? { num_ctx: options.contextLength } : {}),
  },
});

const complete = async (
  options: OllamaOptions,
  input: LlmChatRequest,
  configuration: {
    format?: 'json' | Record<string, unknown>;
    operation: 'planner' | 'answer';
    timeoutMs: number;
  },
): Promise<OllamaResponse> => {
  const response = await request(endpoint(options.baseUrl, '/api/chat'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload(options, input, configuration.format)),
  }, configuration.timeoutMs, {
    provider: 'ollama',
    model: options.model,
    operation: configuration.operation,
    promptTokenEstimate: estimatePromptTokens(input.messages),
    ...(input.maxTokens !== undefined
      ? { completionTokenLimit: input.maxTokens } : {}),
  });

  const result = await response.json() as OllamaResponse;
  logger.info(
    {
      provider: 'ollama',
      model: options.model,
      operation: configuration.operation,
      promptTokens: result.prompt_eval_count,
      completionTokens: result.eval_count,
      totalDurationMs: result.total_duration === undefined
        ? undefined : Math.round(result.total_duration / 1_000_000),
      loadDurationMs: result.load_duration === undefined
        ? undefined : Math.round(result.load_duration / 1_000_000),
      promptEvaluationMs: result.prompt_eval_duration === undefined
        ? undefined : Math.round(result.prompt_eval_duration / 1_000_000),
      completionEvaluationMs: result.eval_duration === undefined
        ? undefined : Math.round(result.eval_duration / 1_000_000),
    },
    'Ollama inference completed',
  );

  return result;
};

export const createOllamaGateway = (options: OllamaOptions): LLMGateway => {
  const plannerTimeoutMs = options.plannerTimeoutMs ?? 10_000;
  const answerTimeoutMs = options.answerTimeoutMs ?? 120_000;
  const healthTimeoutMs = options.healthTimeoutMs ?? 5_000;
  const readinessTimeoutMs = options.readinessTimeoutMs ?? answerTimeoutMs;

  const chat = async (
    input: LlmChatRequest,
    format?: 'json' | Record<string, unknown>,
  ) => {
    try {
      return (await complete(options, input, {
        ...(format ? { format } : {}),
        operation: 'answer',
        timeoutMs: answerTimeoutMs,
      })).message?.content?.trim() ?? '';
    } catch (error) {
      throw ollamaError(
        format ? 'structured request' : 'request',
        error,
        answerTimeoutMs,
        options.model,
      );
    }
  };

  const healthCheck = async () => {
    try {
      const response = await request(
        endpoint(options.baseUrl, '/api/tags'),
        { method: 'GET' },
        healthTimeoutMs,
        {
          provider: 'ollama',
          model: options.model,
          operation: 'health',
          promptTokenEstimate: 0,
          completionTokenLimit: 0,
        },
      );
      const tags = await response.json() as OllamaTagsResponse;
      const available = (tags.models ?? []).some(({ name, model }) =>
        [name, model].some((candidate) =>
          candidate === options.model
          || candidate === `${options.model}:latest`
          || `${candidate ?? ''}:latest` === options.model));
      if (!available)
        throw new Error(
          `Ollama model "${options.model}" is not installed. Install it using:\n\nollama pull ${options.model}`,
        );
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Ollama model "'))
        throw error;
      throw ollamaError('health check', error, healthTimeoutMs, options.model);
    }
  };

  const readinessCheck = async () => {
    await healthCheck();
    try {
      await complete(
        options,
        {
          messages: [{ role: 'user', content: 'Reply with OK.' }],
          temperature: 0,
          maxTokens: 2,
        },
        { operation: 'answer', timeoutMs: readinessTimeoutMs },
      );
    } catch (error) {
      throw ollamaError(
        'inference readiness check',
        error,
        readinessTimeoutMs,
        options.model,
      );
    }
  };

  return {
    name: 'ollama',
    model: options.model,
    plannerModel: options.model,
    chatModel: options.model,
    initialize: readinessCheck,
    healthCheck,
    generate: ({ prompt, ...generation }) =>
      chat({ messages: [{ role: 'user', content: prompt }], ...generation }),
    chat: (input) => chat(input),
    structuredChat: (input) => chat(input, answerSchema),
    stream: async function* (input) {
      try {
        const response = await request(endpoint(options.baseUrl, '/api/chat'), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload(options, input, undefined, true)),
        }, answerTimeoutMs, {
          provider: 'ollama',
          model: options.model,
          operation: 'answer',
          promptTokenEstimate: estimatePromptTokens(input.messages),
          ...(input.maxTokens !== undefined
            ? { completionTokenLimit: input.maxTokens } : {}),
        });
        for await (const value of parseNdjson(response)) {
          const event = value as OllamaResponse;
          const token = event.message?.content;
          if (token) yield token;
        }
      } catch (error) {
        throw ollamaError('streaming', error, answerTimeoutMs, options.model);
      }
    },
    jsonChat: async ({ messages, maxTokens }) => {
      try {
        const result = await complete(
          options,
          { messages, maxTokens, temperature: 0 },
          {
            format: plannerSchema,
            operation: 'planner',
            timeoutMs: plannerTimeoutMs,
          },
        );
        const promptTokens = result.prompt_eval_count;
        const completionTokens = result.eval_count;

        return {
          content: result.message?.content?.trim() ?? '',
          usage: {
            ...(promptTokens !== undefined ? { promptTokens } : {}),
            ...(completionTokens !== undefined ? { completionTokens } : {}),
            ...(promptTokens !== undefined && completionTokens !== undefined
              ? { totalTokens: promptTokens + completionTokens } : {}),
          },
        };
      } catch (error) {
        if (isUnavailable(error))
          throw new QueryPlannerError(
            'PLANNER_NETWORK_ERROR',
            unavailableMessage,
            true,
            { cause: error },
          );
        if (isProviderHttpError(error) && error.timedOut)
          throw new QueryPlannerError(
            'PLANNER_TIMEOUT',
            `ollama planner timed out after ${plannerTimeoutMs}ms`,
            false,
            { cause: error },
          );
        throw plannerProviderError('ollama', error);
      }
    },
  };
};
