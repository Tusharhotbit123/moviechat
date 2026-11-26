import type { TurnOutcome, TurnOutcomeStatus } from '@/interfaces/chat';
import type { ConversationContextEntry } from '@/interfaces/conversations';
import type { ExecutionResult } from '@/interfaces/execution';
import type { QueryUnderstanding } from '@/interfaces/query-understanding';
import type { RetrievalEngineResult } from '@/interfaces/retrieval';
import { logger, PipelineTrace } from '@/logger';
import { asRecord } from '@/utils/text.js';
import { ContextAssemblyEngine } from './context-assembly/index.js';
import { ConversationContextService } from './conversation/conversation-context.service.js';
import { GroundingPolicy, LLMGenerationEngine } from './generation/index.js';
import { ResponsePostProcessingEngine } from './postprocessing/index.js';
import { QueryPreprocessingService } from './preprocessing/index.js';
import { PromptAssemblyEngine } from './prompt-assembly/index.js';
import { QueryUnderstandingService } from './query-understanding/index.js';
import { EntityLinker } from './query-understanding/entity-linker.service.js';
import { ChatRetrievalService } from './retrieval/index.js';

const INSUFFICIENT = "I couldn't find enough information in the knowledge base.";
const GENERATION_FAILED =
  'I found relevant information, but the answer service is temporarily unavailable. Please try again.';

export interface ChatPipelineInput {
  query: string;
  history: Array<{ role: string; content: string }>;
  context: readonly ConversationContextEntry[];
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
  static async run(input: ChatPipelineInput): Promise<TurnOutcome> {
    const startedAt = performance.now();
    const raw = await traced(
      'PREPROCESS',
      '🧹',
      () => QueryPreprocessingService.process(input.query),
      ({ originalQuery }) => ({ canonicalQuery: originalQuery }),
    );
    const currentNlp = await EntityLinker.analyze(raw.originalQuery);
    const resolution = await traced(
      'CONVERSATION RESOLVER',
      '🧩',
      () => ConversationContextService.resolve(raw, currentNlp, input.context),
      ({ resolvedQuery }) => ({ resolvedQuery }),
    );
    const canonical =
      resolution.resolvedQuery === raw.originalQuery
        ? raw
        : QueryPreprocessingService.process(resolution.resolvedQuery);

    const finish = (
      status: TurnOutcomeStatus,
      options: Readonly<{
        understanding?: QueryUnderstanding | null;
        answer?: string;
        execution?: ExecutionResult | null;
        contextEntry?: ConversationContextEntry | null;
        error?: unknown;
        generation?: TurnOutcome['generation'];
      }> = {},
    ): TurnOutcome => {
      const understanding = options.understanding ?? null;
      const execution = options.execution ?? null;
      logger.info(
        {
          status,
          intent: understanding?.intent ?? null,
          retrievalStrategy: execution?.metadata.retrievalStrategy ?? null,
          retrievedChunks: execution?.documents.length ?? 0,
        },
        'MovieChat turn completed',
      );

      return {
        status,
        query: input.query,
        understanding,
        answer: options.answer ?? INSUFFICIENT,
        sources: execution?.documents ?? [],
        execution,
        resolution,
        contextEntry: options.contextEntry ?? null,
        pendingClarification: resolution.pendingClarification,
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

    if (resolution.status !== 'RESOLVED')
      return finish('NEEDS_CLARIFICATION', {
        answer: ConversationContextService.clarificationQuestion(resolution),
      });

    let understanding: QueryUnderstanding;
    try {
      understanding = await traced(
        'QUERY UNDERSTANDING',
        '🧠',
        async () =>
          QueryUnderstandingService.understand(
            canonical,
            undefined,
            resolution,
            canonical === raw
              ? currentNlp
              : await EntityLinker.analyze(canonical.originalQuery),
          ),
        ({ intent, task }) => ({ intent, task }),
      );
    } catch (error) {
      PipelineTrace.failure('QUERY_UNDERSTANDING', error, startedAt);

      return finish('PLANNING_FAILURE', { error });
    }

    let retrieval: RetrievalEngineResult;
    try {
      retrieval = await traced(
        'RETRIEVAL',
        '🔍',
        () => ChatRetrievalService.retrieve(canonical, understanding),
        ({ strategy, totalChunks }) => ({
          retrievalStrategy: strategy,
          retrievalChunks: totalChunks,
        }),
      );
    } catch (error) {
      PipelineTrace.failure('RETRIEVAL', error, startedAt);

      return finish('RETRIEVAL_FAILURE', { understanding, error });
    }

    let execution: ExecutionResult | null = null;
    try {
      const context = await traced(
        'CONTEXT',
        '📚',
        () =>
          ContextAssemblyEngine.assemble(canonical, understanding, {
            retrieval,
            conversation: input.history.flatMap(({ role, content }) =>
              role === 'user' || role === 'assistant' ? [{ role, content }] : [],
            ),
          }),
        ({ totalBlocks }) => ({ totalContextBlocks: totalBlocks }),
      );
      const prompt = await traced(
        'PROMPT',
        '🤖',
        () => PromptAssemblyEngine.assemble(canonical, understanding, context),
        ({ template }) => ({ promptTemplate: template }),
      );
      // Only chunks that made it into the prompt count as evidence.
      const evidenceIds = new Set(
        prompt.evidenceIds ?? retrieval.chunks.map(({ id }) => id),
      );
      const chunks = retrieval.chunks.filter(({ id }) => evidenceIds.has(id));
      const evidence = { ...retrieval, chunks, totalChunks: chunks.length };
      if (!GroundingPolicy.evaluate(understanding, evidence).allowed)
        return finish('INSUFFICIENT_EVIDENCE', { understanding });

      execution = {
        structuredData: {},
        documents: chunks.map((chunk) => ({
          id: chunk.id,
          documentId: chunk.documentId ?? chunk.id,
          title: chunk.movieTitle ?? chunk.section ?? chunk.source,
          content: chunk.text,
          sourceUri: chunk.source,
          score: chunk.score,
          metadata: {
            ...asRecord(chunk.metadata),
            ...(chunk.section ? { section: chunk.section } : {}),
            ...(chunk.movieId ? { movieId: chunk.movieId } : {}),
            ...(chunk.movieTitle ? { movieTitle: chunk.movieTitle } : {}),
          },
        })),
        metadata: {
          queryUnderstanding: understanding,
          retrievalStrategy: evidence.strategy,
          retrievalLatencyMs: evidence.retrievalTimeMs,
          retrievedChunks: evidence.totalChunks,
        },
      };
      const generation = await traced(
        'GENERATION',
        '💡',
        () => LLMGenerationEngine.generate(prompt),
        ({ provider, model }) => ({ llmProvider: provider, model }),
      );
      const response = await traced(
        'RESPONSE',
        '📤',
        () =>
          ResponsePostProcessingEngine.process({
            generation,
            metadata: {
              intent: understanding.intent,
              task: understanding.task,
              retrievalStrategy: evidence.strategy,
            },
          }),
        () => ({
          totalRequestTimeMs: Math.round((performance.now() - startedAt) * 100) / 100,
        }),
      );

      return finish('SUCCESS', {
        understanding,
        answer: response.message,
        execution,
        contextEntry: ConversationContextService.createEntry(understanding),
        generation,
      });
    } catch (error) {
      PipelineTrace.failure('CONTEXT_PROMPT_GENERATION_OR_RESPONSE', error, startedAt);

      return finish('GENERATION_FAILURE', {
        understanding,
        answer: GENERATION_FAILED,
        execution,
        error,
      });
    }
  }
}
