import type { LLMGateway, LlmChatRequest } from '@/interfaces/llm';
import { logger } from '@/logger';
import { estimatePromptTokens, parseNdjson, request } from './http-client.js';
import { isProviderHttpError, providerError } from './gateway-errors.js';

interface OllamaOptions {
  model: string;
  baseUrl: string;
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
  error instanceof TypeError ||
  (error instanceof Error &&
    /ECONNREFUSED|fetch failed|network/i.test(
      `${error.message} ${String(error.cause ?? '')}`,
    ));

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

const payload = (options: OllamaOptions, input: LlmChatRequest, stream = false) => ({
  model: options.model,
  messages: input.messages,
  stream,
  ...(options.keepAlive ? { keep_alive: options.keepAlive } : {}),
  options: {
    temperature: input.temperature ?? 0.2,
    ...(input.maxTokens ? { num_predict: input.maxTokens } : {}),
    ...(options.contextLength ? { num_ctx: options.contextLength } : {}),
  },
});

const complete = async (
  options: OllamaOptions,
  input: LlmChatRequest,
  configuration: {
    timeoutMs: number;
  },
): Promise<OllamaResponse> => {
  const response = await request(
    endpoint(options.baseUrl, '/api/chat'),
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload(options, input)),
    },
    configuration.timeoutMs,
    {
      provider: 'ollama',
      model: options.model,
      operation: 'answer',
      promptTokenEstimate: estimatePromptTokens(input.messages),
      ...(input.maxTokens !== undefined ? { completionTokenLimit: input.maxTokens } : {}),
    },
  );

  const result = (await response.json()) as OllamaResponse;
  logger.info(
    {
      provider: 'ollama',
      model: options.model,
      operation: 'answer',
      promptTokens: result.prompt_eval_count,
      completionTokens: result.eval_count,
      totalDurationMs:
        result.total_duration === undefined
          ? undefined
          : Math.round(result.total_duration / 1_000_000),
      loadDurationMs:
        result.load_duration === undefined
          ? undefined
          : Math.round(result.load_duration / 1_000_000),
      promptEvaluationMs:
        result.prompt_eval_duration === undefined
          ? undefined
          : Math.round(result.prompt_eval_duration / 1_000_000),
      completionEvaluationMs:
        result.eval_duration === undefined
          ? undefined
          : Math.round(result.eval_duration / 1_000_000),
    },
    'Ollama inference completed',
  );

  return result;
};

export const createOllamaGateway = (options: OllamaOptions): LLMGateway => {
  const answerTimeoutMs = options.answerTimeoutMs ?? 120_000;
  const healthTimeoutMs = options.healthTimeoutMs ?? 5_000;
  const readinessTimeoutMs = options.readinessTimeoutMs ?? answerTimeoutMs;

  const chat = async (input: LlmChatRequest) => {
    try {
      return (
        (
          await complete(options, input, {
            timeoutMs: answerTimeoutMs,
          })
        ).message?.content?.trim() ?? ''
      );
    } catch (error) {
      throw ollamaError('request', error, answerTimeoutMs, options.model);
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
      const tags = (await response.json()) as OllamaTagsResponse;
      const available = (tags.models ?? []).some(({ name, model }) =>
        [name, model].some(
          (candidate) =>
            candidate === options.model ||
            candidate === `${options.model}:latest` ||
            `${candidate ?? ''}:latest` === options.model,
        ),
      );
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
        { timeoutMs: readinessTimeoutMs },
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
    initialize: readinessCheck,
    healthCheck,
    chat: (input) => chat(input),
    stream: async function* (input) {
      try {
        const response = await request(
          endpoint(options.baseUrl, '/api/chat'),
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload(options, input, true)),
          },
          answerTimeoutMs,
          {
            provider: 'ollama',
            model: options.model,
            operation: 'answer',
            promptTokenEstimate: estimatePromptTokens(input.messages),
            ...(input.maxTokens !== undefined
              ? { completionTokenLimit: input.maxTokens }
              : {}),
          },
        );
        for await (const value of parseNdjson(response)) {
          const event = value as OllamaResponse;
          const token = event.message?.content;
          if (token) yield token;
        }
      } catch (error) {
        throw ollamaError('streaming', error, answerTimeoutMs, options.model);
      }
    },
  };
};
