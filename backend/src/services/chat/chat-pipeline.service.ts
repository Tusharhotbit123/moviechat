import type { TurnOutcome, TurnOutcomeStatus } from '@/interfaces/chat';
import type { ConversationContextEntry } from '@/interfaces/conversations';
import type { ExecutionResult } from '@/interfaces/execution';
import type { QueryUnderstanding } from '@/interfaces/query-understanding';
import type { RetrievalEngineResult } from '@/interfaces/retrieval';
import { logger, PipelineTrace } from '@/logger';
import { ContextAssemblyEngine } from './context-assembly/index.js';
import { ConversationContextService } from './conversation/conversation-context.service.js';
import {
  GroundedResponseStream,
  GroundingPolicy,
  LLMGenerationEngine,
} from './generation/index.js';
import { ResponsePostProcessingEngine } from './postprocessing/index.js';
import { QueryPreprocessingService } from './preprocessing/index.js';
import { PromptAssemblyEngine } from './prompt-assembly/index.js';
import { QueryUnderstandingService } from './query-understanding/index.js';
import { NlpQueryAnalyzer } from './query-understanding/nlp-query-analyzer.service.js';
import { ChatRetrievalService } from './retrieval/index.js';

const INSUFFICIENT = "I couldn't find enough information in the knowledge base.";
const GENERATION_FAILED =
  'I found relevant information, but the answer service is temporarily unavailable. Please try again.';

export interface ChatPipelineInput {
  query: string;
  history: Array<{ role: string; content: string }>;
  context: readonly ConversationContextEntry[];
}

export class ChatPipeline {
  static async run(input: ChatPipelineInput): Promise<TurnOutcome> {
    const startedAt = performance.now();
    let stageStartedAt = performance.now();
    const raw = QueryPreprocessingService.process(input.query);
    PipelineTrace.stage(
      'PREPROCESS',
      '🧹',
      { canonicalQuery: raw.originalQuery },
      stageStartedAt,
    );
    const currentNlp = NlpQueryAnalyzer.analyze(raw.originalQuery);
    stageStartedAt = performance.now();
    const resolution = ConversationContextService.resolve(raw, currentNlp, input.context);
    const canonical =
      resolution.resolvedQuery === raw.originalQuery
        ? raw
        : QueryPreprocessingService.process(resolution.resolvedQuery);
    PipelineTrace.stage(
      'CONVERSATION RESOLVER',
      '🧩',
      { resolvedQuery: resolution.resolvedQuery },
      stageStartedAt,
    );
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

    if (resolution.status !== 'RESOLVED') {
      const reference = resolution.conversationReferences.find(
        ({ status }) => status !== 'RESOLVED',
      );
      const names = [...new Set(reference?.candidates.map(({ name }) => name) ?? [])];
      const movie =
        reference &&
        (/\b(?:movie|film|one|it|its)\b/iu.test(reference.reference) ||
          reference.candidates.some(({ type }) => type === 'MOVIE'));
      const person =
        reference &&
        (/\b(?:he|him|his|she|her|director|actor|person)\b/iu.test(reference.reference) ||
          reference.candidates.some(({ type }) =>
            ['PERSON', 'ACTOR', 'DIRECTOR', 'WRITER', 'COMPOSER', 'PRODUCER'].includes(
              type,
            ),
          ));
      const answer =
        reference?.status === 'AMBIGUOUS' && names.length > 1
          ? `Do you mean ${names.slice(0, 3).join(' or ')}?`
          : movie
            ? 'Which movie are you referring to?'
            : person
              ? 'Which person are you referring to?'
              : 'Which person or movie are you referring to?';

      return finish('NEEDS_CLARIFICATION', { answer });
    }

    let understanding: QueryUnderstanding;
    try {
      stageStartedAt = performance.now();
      const nlp =
        canonical.originalQuery === raw.originalQuery
          ? currentNlp
          : NlpQueryAnalyzer.analyze(canonical.originalQuery);
      understanding = await QueryUnderstandingService.understand(
        canonical,
        undefined,
        resolution,
        nlp,
      );
      PipelineTrace.stage(
        'QUERY UNDERSTANDING',
        '🧠',
        { intent: understanding.intent, task: understanding.task },
        stageStartedAt,
      );
    } catch (error) {
      PipelineTrace.failure('QUERY_UNDERSTANDING', error, startedAt);

      return finish('PLANNING_FAILURE', { error });
    }
    let retrieval: RetrievalEngineResult;
    try {
      stageStartedAt = performance.now();
      retrieval = await ChatRetrievalService.retrieve(canonical, understanding);
      PipelineTrace.stage(
        'RETRIEVAL',
        '🔍',
        { retrievalStrategy: retrieval.strategy, retrievalChunks: retrieval.totalChunks },
        stageStartedAt,
      );
    } catch (error) {
      PipelineTrace.failure('RETRIEVAL', error, startedAt);

      return finish('RETRIEVAL_FAILURE', { understanding, error });
    }
    if (!GroundingPolicy.evaluate(understanding, retrieval).allowed)
      return finish('INSUFFICIENT_EVIDENCE', { understanding });

    let execution: ExecutionResult | null = null;
    try {
      stageStartedAt = performance.now();
      const context = await ContextAssemblyEngine.assemble(canonical, understanding, {
        retrieval,
        conversation: input.history.flatMap(({ role, content }) =>
          role === 'user' || role === 'assistant' ? [{ role, content }] : [],
        ),
      });
      PipelineTrace.stage(
        'CONTEXT',
        '📚',
        { totalContextBlocks: context.totalBlocks },
        stageStartedAt,
      );
      stageStartedAt = performance.now();
      const prompt = PromptAssemblyEngine.assemble(canonical, understanding, context);
      const evidenceIds = new Set(
        prompt.evidenceIds ?? retrieval.chunks.map(({ id }) => id),
      );
      const chunks = retrieval.chunks.filter(({ id }) => evidenceIds.has(id));
      const evidence = { ...retrieval, chunks, totalChunks: chunks.length };
      PipelineTrace.stage(
        'PROMPT',
        '🤖',
        { promptTemplate: prompt.template },
        stageStartedAt,
      );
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
            ...(chunk.metadata && typeof chunk.metadata === 'object'
              ? (chunk.metadata as Record<string, unknown>)
              : {}),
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
      stageStartedAt = performance.now();
      let generation = await LLMGenerationEngine.generate(prompt);
      const grounded = GroundedResponseStream.create(understanding, evidence);
      if (grounded.grounded) {
        GroundedResponseStream.push(grounded, generation.response);
        GroundedResponseStream.finish(grounded);
        const response = GroundedResponseStream.response(grounded).trim();
        if (!response) return finish('INSUFFICIENT_EVIDENCE', { understanding });
        generation = Object.freeze({ ...generation, response });
      }
      PipelineTrace.stage(
        'GENERATION',
        '💡',
        { llmProvider: generation.provider, model: generation.model },
        stageStartedAt,
      );
      stageStartedAt = performance.now();
      const response = ResponsePostProcessingEngine.process({
        generation,
        sources: chunks.map(({ id, source, section }) => ({
          id,
          source,
          ...(section ? { section } : {}),
        })),
        metadata: {
          intent: understanding.intent,
          task: understanding.task,
          retrievalStrategy: evidence.strategy,
        },
      });
      PipelineTrace.stage(
        'RESPONSE',
        '📤',
        { totalRequestTimeMs: Math.round((performance.now() - startedAt) * 100) / 100 },
        stageStartedAt,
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
