import { env } from '@/config';
import { LlmClient } from '@/config/llm/llm.client.js';
import { logger } from '@/config/logger';
import type { GenerationResult } from '@/services/chat/4-generation/generation-engine.interface.js';
import type { PromptAssemblyResult } from '@/services/chat/3-prompt-assembly/prompt-assembly.interface.js';
import { estimateTokens } from '@/services/chat/3-prompt-assembly/index.js';

/** One model call per turn: the answer model, then the fallback if it fails or returns nothing. */
export class LLMGenerationEngine {

  static async generate(prompt: PromptAssemblyResult): Promise<GenerationResult> {

    const startedAt = performance.now();
    const messages = [
      { role: 'system' as const, content: prompt.systemPrompt },
      ...prompt.history,
      { role: 'user' as const, content: prompt.userPrompt },
    ];
    let lastError: unknown = new Error('No LLM endpoint is configured');

    for (const endpoint of [LlmClient.answer, LlmClient.fallback]) {

      if (!endpoint) break;

      try {

        const { text, finishReason } = await LlmClient.chat(endpoint, messages, env.ANSWER_MAX_TOKENS);

        return Object.freeze({
          response: text,
          model: endpoint.model,
          provider: endpoint.provider,
          inputTokens: prompt.estimatedTokens,
          outputTokens: estimateTokens(text),
          generationTimeMs: performance.now() - startedAt,
          finishReason,
        });

      } catch (error) {

        logger.warn({ error, provider: endpoint.provider, model: endpoint.model }, 'LLM request failed');
        lastError = error;

      }

    }

    throw lastError;

  }

}
