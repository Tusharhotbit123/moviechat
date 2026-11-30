import { env } from '@/config';
import type {
  GenerationOptions,
  GenerationResult,
} from '@/services/chat/generation/generation-engine.interface.js';
import type { PromptAssemblyResult } from '@/services/chat/prompt-assembly/prompt-assembly.interface.js';
import { estimateTokens } from '@/services/chat/text.js';
import { LlmClient } from '@/services/llm/llm.client.js';

/**
 * One model call per turn: the answer model, then the fallback if it fails
 * or returns nothing. The reply is plain text; cancellation is not retried.
 */
export class LLMGenerationEngine {
  static async generate(
    prompt: PromptAssemblyResult,
    options: GenerationOptions = {},
  ): Promise<GenerationResult> {
    const startedAt = performance.now();
    const maxTokens = options.maxTokens ?? env.ANSWER_MAX_TOKENS;
    const messages = [
      { role: 'system' as const, content: prompt.systemPrompt },
      ...prompt.history,
      { role: 'user' as const, content: prompt.userPrompt },
    ];
    let lastError: unknown = new Error('No LLM endpoint is configured');

    for (const endpoint of LlmClient.endpoints()) {
      try {
        const response = await LlmClient.chat(endpoint, {
          messages,
          temperature: options.temperature ?? 0.2,
          maxTokens,
          ...(options.signal ? { signal: options.signal } : {}),
        });
        const outputTokens = estimateTokens(response);

        return Object.freeze({
          response,
          model: endpoint.model,
          provider: endpoint.provider,
          inputTokens: prompt.estimatedTokens,
          outputTokens,
          generationTimeMs: performance.now() - startedAt,
          finishReason: outputTokens >= maxTokens ? 'length' : 'stop',
        });
      } catch (error) {
        if (options.signal?.aborted) throw error;
        lastError = error;
      }
    }

    throw lastError;
  }
}
