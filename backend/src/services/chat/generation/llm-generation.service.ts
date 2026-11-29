import { env } from '@/config';
import type { GenerationOptions, GenerationResult } from '@/interfaces/generation';
import type { LLMGateway } from '@/interfaces/llm';
import type { PromptAssemblyResult } from '@/interfaces/prompt';
import { LLMFactory } from '@/gateways/llm';
import { estimateTokens } from '@/utils/text.js';

const DEFAULT_TIMEOUT_MS = 120_000;

const generationError = (
  name: 'GenerationCancelledError' | 'GenerationTimeoutError',
): Error =>
  Object.assign(
    new Error(
      name === 'GenerationCancelledError'
        ? 'LLM generation was cancelled'
        : 'LLM generation timed out',
    ),
    { name },
  );

const isCancellation = (error: unknown): boolean =>
  error instanceof Error && error.name === 'GenerationCancelledError';

/** System rules, earlier turns, this turn's facts and question, then any correction request. */
const messages = (prompt: PromptAssemblyResult) => [
  { role: 'system' as const, content: prompt.systemPrompt },
  ...prompt.history,
  { role: 'user' as const, content: prompt.userPrompt },
  ...(prompt.followUp ?? []),
];

const controlled = async <T>(
  operation: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T> => {
  if (signal?.aborted) throw generationError('GenerationCancelledError');

  let timeout: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(
      () => reject(generationError('GenerationTimeoutError')),
      timeoutMs,
    );
    timeout.unref();
  });
  const abortPromise = new Promise<never>((_resolve, reject) => {
    if (!signal) return;
    abort = () => reject(generationError('GenerationCancelledError'));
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
  const configured = options.providers ?? LLMFactory.getAnswerGateways();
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
    inputTokens: prompt.estimatedTokens,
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
    const maxTokens = options.maxTokens ?? env.ANSWER_MAX_TOKENS;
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
}
