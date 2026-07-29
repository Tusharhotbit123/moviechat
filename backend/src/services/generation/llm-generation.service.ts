import type {
  GenerationOptions,
  GenerationResult,
} from '@/interfaces/generation';
import type { LLMGateway } from '@/interfaces/llm';
import type { PromptAssemblyResult } from '@/interfaces/prompt';
import { LLMFactory } from '@/services/llm';

const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_TOKENS = 1_500;

const generationError = (
  name: 'GenerationCancelledError' | 'GenerationTimeoutError',
  message: string,
): Error => Object.assign(new Error(message), { name });

const cancellationError = (): Error =>
  generationError('GenerationCancelledError', 'LLM generation was cancelled');

const timeoutError = (): Error =>
  generationError('GenerationTimeoutError', 'LLM generation timed out');

const isCancellation = (error: unknown): boolean =>
  error instanceof Error && error.name === 'GenerationCancelledError';

const estimateTokens = (value: string): number =>
  value ? Math.ceil(value.length / 4) : 0;

const messages = (prompt: PromptAssemblyResult) => [
  { role: 'system' as const, content: prompt.systemPrompt },
  { role: 'user' as const, content: prompt.userPrompt },
];

const controlled = async <T>(
  operation: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T> => {
  if (signal?.aborted) throw cancellationError();

  let timeout: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => reject(timeoutError()), timeoutMs);
    timeout.unref();
  });
  const abortPromise = new Promise<never>((_resolve, reject) => {
    if (!signal) return;
    abort = () => reject(cancellationError());
    signal.addEventListener('abort', abort, { once: true });
  });

  try {
    return await Promise.race([operation, timeoutPromise, abortPromise]);
  } finally {
    if (timeout) clearTimeout(timeout);
    if (signal && abort) signal.removeEventListener('abort', abort);
  }
};

const gateways = (options: GenerationOptions): readonly LLMGateway[] => {
  const configured = options.providers ?? [LLMFactory.getAnswerGateway()];
  if (!configured.length) throw new Error('At least one LLM provider is required');

  return configured;
};

const result = (
  prompt: PromptAssemblyResult,
  response: string,
  gateway: LLMGateway,
  startedAt: number,
  maxTokens: number,
): GenerationResult => {
  const outputTokens = estimateTokens(response);

  return Object.freeze({
    response,
    model: gateway.model,
    provider: gateway.name,
    inputTokens: estimateTokens(prompt.systemPrompt) + estimateTokens(prompt.userPrompt),
    outputTokens,
    generationTimeMs: performance.now() - startedAt,
    finishReason: outputTokens >= maxTokens ? 'length' : 'stop',
  });
};

export class LLMGenerationEngine {
  static async generate(
    prompt: PromptAssemblyResult,
    options: GenerationOptions = {},
  ): Promise<GenerationResult> {
    const startedAt = performance.now();
    const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
    let lastError: unknown;

    for (const gateway of gateways(options)) {
      try {
        const response = await controlled(
          gateway.chat({
            messages: messages(prompt),
            temperature: options.temperature ?? 0.2,
            maxTokens,
          }),
          options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
          options.signal,
        );

        return result(prompt, response, gateway, startedAt, maxTokens);
      } catch (error) {
        if (isCancellation(error)) throw error;
        lastError = error;
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error('All configured LLM providers failed');
  }

  static async *stream(
    prompt: PromptAssemblyResult,
    options: GenerationOptions = {},
  ): AsyncGenerator<string, GenerationResult> {
    const startedAt = performance.now();
    const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
    let lastError: unknown;

    for (const gateway of gateways(options)) {
      const iterator = gateway
        .stream({
          messages: messages(prompt),
          temperature: options.temperature ?? 0.2,
          maxTokens,
        })
        [Symbol.asyncIterator]();
      let response = '';

      try {
        while (true) {
          const elapsed = performance.now() - startedAt;
          const remaining = (options.timeoutMs ?? DEFAULT_TIMEOUT_MS) - elapsed;
          if (remaining <= 0) throw timeoutError();
          const next = await controlled(iterator.next(), remaining, options.signal);
          if (next.done) break;
          response += next.value;
          yield next.value;
        }

        return result(prompt, response, gateway, startedAt, maxTokens);
      } catch (error) {
        await iterator.return?.();
        if (isCancellation(error) || response) throw error;
        lastError = error;
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error('All configured LLM providers failed');
  }
}
