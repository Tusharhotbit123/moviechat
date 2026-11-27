import type { TurnOutcome, TurnOutcomeStatus } from '@/interfaces/chat';
import type { ExecutionResult } from '@/interfaces/execution';
import type { GenerationResult } from '@/interfaces/generation';
import type { PromptAssemblyResult, PromptMessage } from '@/interfaces/prompt';
import { logger, PipelineTrace } from '@/logger';
import { GroundingService, LLMGenerationEngine, NOT_FOUND } from './generation/index.js';
import { CitationMapper, ResponsePostProcessingEngine } from './postprocessing/index.js';
import { QueryPreprocessingService } from './preprocessing/index.js';
import { PromptAssemblyEngine } from './prompt-assembly/index.js';

const GENERATION_FAILED =
  'I found relevant information, but the answer service is temporarily unavailable. Please try again.';

export interface ChatPipelineInput {
  query: string;
  history: Array<{ role: string; content: string }>;
}

/** Runs one stage and writes its trace line (title, icon and the fields picked from its result). */
const traced = async <T>(
  title: string,
  icon: string,
  run: () => T | Promise<T>,
  fields: (result: T) => Record<string, unknown>,
): Promise<T> => {
  const startedAt = performance.now();
  const result = await run();
  PipelineTrace.stage(title, icon, fields(result), startedAt);

  return result;
};

export class ChatPipeline {
  /**
   * The prompt for one turn. Retrieval was removed and is being rewritten, so
   * the prompt carries no evidence yet: only the question and earlier turns.
   */
  static buildPrompt(
    question: string,
    history: readonly PromptMessage[],
  ): PromptAssemblyResult {
    return PromptAssemblyEngine.assemble({
      question,
      chunks: [],
      facts: [],
      related: [],
      history,
    });
  }

  static async run(input: ChatPipelineInput): Promise<TurnOutcome> {
    const startedAt = performance.now();
    // The normalized query has no consumer until the new retrieval service is plugged in.
    await traced(
      'PREPROCESS',
      '🧹',
      () => QueryPreprocessingService.process(input.query),
      ({ originalQuery }) => ({ canonicalQuery: originalQuery }),
    );

    const finish = (
      status: TurnOutcomeStatus,
      options: Readonly<{
        answer?: string;
        execution?: ExecutionResult | null;
        error?: unknown;
        generation?: GenerationResult;
      }> = {},
    ): TurnOutcome => {
      const execution = options.execution ?? null;
      logger.info(
        {
          status,
          grounded: execution?.metadata.grounded ?? null,
          retrievedChunks: execution?.metadata.retrievedChunks ?? 0,
          citedSources: execution?.documents.length ?? 0,
        },
        'MovieChat turn completed',
      );

      return {
        status,
        query: input.query,
        answer: options.answer ?? NOT_FOUND,
        sources: execution?.documents ?? [],
        execution,
        ...(options.generation ? { generation: options.generation } : {}),
        ...(options.error
          ? {
              error:
                options.error instanceof Error
                  ? options.error.message
                  : String(options.error),
            }
          : {}),
      };
    };

    let execution: ExecutionResult | null = null;
    try {
      const prompt = await traced(
        'PROMPT',
        '🤖',
        () =>
          ChatPipeline.buildPrompt(
            input.query,
            input.history.flatMap(({ role, content }) =>
              role === 'user' || role === 'assistant' ? [{ role, content }] : [],
            ),
          ),
        ({ references, history, estimatedTokens }) => ({
          references: references.length,
          historyMessages: history.length,
          estimatedTokens,
        }),
      );
      const generation = await traced(
        'GENERATION',
        '💡',
        () => LLMGenerationEngine.generate(prompt, { temperature: 0 }),
        ({ provider, model }) => ({ llmProvider: provider, model }),
      );
      const grounding = await traced(
        'GROUNDING',
        '🧷',
        () => GroundingService.check(generation.response, prompt.references),
        ({ grounded, rule }) => ({ grounded, rule }),
      );
      const response = ResponsePostProcessingEngine.process({
        generation: { ...generation, response: grounding.answer },
      });
      const { message, cited } = CitationMapper.apply(
        response.message,
        prompt.references,
      );
      execution = {
        structuredData: {},
        documents: cited.map((reference) => ({
          id: reference.kind === 'chunk' ? reference.id : `catalog:${reference.id}`,
          documentId: reference.id,
          title: reference.section
            ? `${reference.movieTitle} — ${reference.section}`
            : reference.movieTitle,
          content: reference.text,
          sourceUri: reference.sourceUri,
          score: 1,
          metadata: { kind: reference.kind, movieTitle: reference.movieTitle },
        })),
        metadata: {
          retrievedChunks: 0,
          grounded: grounding.grounded,
          groundingRule: grounding.rule,
        },
      };
      PipelineTrace.stage(
        'RESPONSE',
        '📤',
        { totalRequestTimeMs: Math.round((performance.now() - startedAt) * 100) / 100 },
        performance.now(),
      );

      return finish(message === NOT_FOUND ? 'INSUFFICIENT_EVIDENCE' : 'SUCCESS', {
        answer: message,
        execution,
        generation,
      });
    } catch (error) {
      PipelineTrace.failure('CONTEXT_PROMPT_GENERATION_OR_RESPONSE', error, startedAt);

      return finish('GENERATION_FAILURE', {
        answer: GENERATION_FAILED,
        execution,
        error,
      });
    }
  }
}
