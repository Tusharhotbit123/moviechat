import type { TurnOutcome, TurnOutcomeStatus } from '@/interfaces/chat';
import type {
  ConversationResolutionResult,
  ConversationState,
} from '@/interfaces/conversations';
import type { ContextAssemblyResult } from '@/interfaces/context';
import type { ExecutionResult } from '@/interfaces/execution';
import type { GenerationResult } from '@/interfaces/generation';
import type { ResponsePostProcessingResult } from '@/interfaces/postprocessing';
import type { PromptAssemblyResult } from '@/interfaces/prompt';
import type { QueryAnalysisResult, QueryPlan } from '@/interfaces/query-understanding';
import type { RetrievalEngineResult } from '@/interfaces/retrieval';
import { logger, PipelineTrace } from '@/logger';
import { ContextAssemblyEngine } from '@/services/context-assembly';
import { ConversationContextService } from './conversation-context.service.js';
import { ConversationStateService } from './conversation-state.service.js';
import { LLMGenerationEngine } from '@/services/generation';
import { ResponsePostProcessingEngine } from '@/services/postprocessing';
import { QueryPreprocessingService, type CanonicalQuery } from '@/services/preprocessing';
import { PromptAssemblyEngine } from '@/services/prompt-assembly';
import { QueryAnalysisEngine, TaskPlanner } from '@/services/query-understanding';
import { RetrievalEngine } from '@/services/retrieval-engine';
import {
  GENERATION_FAILURE_RESPONSE,
  INSUFFICIENT_EVIDENCE_RESPONSE,
} from './conversation-response.constants.js';

export interface TurnOrchestratorInput {
  query: string;
  history: Array<{ role: string; content: string }>;
  state: ConversationState;
}

export interface TurnOrchestratorOptions {

  resolveConversation?: (
    query: CanonicalQuery,
    state: ConversationState,
  ) => ConversationResolutionResult;
  analyze?: (
    query: CanonicalQuery,
    resolution: ConversationResolutionResult,
  ) => Promise<QueryAnalysisResult>;
  plan?: (query: CanonicalQuery, analysis: QueryAnalysisResult) => QueryPlan;
  retrieve?: (
    query: CanonicalQuery,
    analysis: QueryAnalysisResult,
  ) => Promise<RetrievalEngineResult>;
  assembleContext?: (
    query: CanonicalQuery,
    analysis: QueryAnalysisResult,
    retrieval: RetrievalEngineResult,
    input: TurnOrchestratorInput,
  ) => Promise<ContextAssemblyResult>;
  assemblePrompt?: (
    query: CanonicalQuery,
    analysis: QueryAnalysisResult,
    context: ContextAssemblyResult,
  ) => PromptAssemblyResult;
  generatePrompt?: (prompt: PromptAssemblyResult) => Promise<GenerationResult>;
  postprocess?: (
    generation: GenerationResult,
    retrieval: RetrievalEngineResult,
    analysis: QueryAnalysisResult,
  ) => ResponsePostProcessingResult;
}

const toDocuments = (retrieval: RetrievalEngineResult) =>
  retrieval.chunks.map((chunk) => {
    const metadata =
      chunk.metadata && typeof chunk.metadata === 'object'
        ? (chunk.metadata as Record<string, unknown>)
        : {};

    return {
      id: chunk.id,
      documentId: chunk.documentId ?? chunk.id,
      title: chunk.movieTitle ?? chunk.section ?? chunk.source,
      content: chunk.text,
      sourceUri: chunk.source,
      score: chunk.score,
      metadata: {
        ...metadata,
        ...(chunk.section ? { section: chunk.section } : {}),
        ...(chunk.movieId ? { movieId: chunk.movieId } : {}),
        ...(chunk.movieTitle ? { movieTitle: chunk.movieTitle } : {}),
      },
    };
  });

const executionResult = (
  retrieval: RetrievalEngineResult,
  analysis: QueryAnalysisResult,
): ExecutionResult => ({
  structuredData: {},
  documents: toDocuments(retrieval),
  metadata: {
    queryAnalysis: analysis,
    retrievalStrategy: retrieval.strategy,
    retrievalLatencyMs: retrieval.retrievalTimeMs,
    retrievedChunks: retrieval.totalChunks,
  },
});

const outcome = (
  status: TurnOutcomeStatus,
  input: TurnOrchestratorInput,
  plan: QueryPlan | null,
  answer: string,
  execution: ExecutionResult | null,
  stateAfter: ConversationState,
  error?: unknown,
  generation?: GenerationResult,
): TurnOutcome => {
  logger.info(
    {
      status,
      intent: plan?.intent ?? null,
      retrievalStrategy: plan?.retrievalStrategy ?? null,
      retrievedChunks: execution?.documents.length ?? 0,
    },
    'MovieChat turn completed',
  );

  return {
    status,
    query: input.query,
    plan,
    answer,
    sources: execution?.documents ?? [],
    execution,
    stateBefore: input.state,
    stateAfter,
    ...(generation ? { generation } : {}),
    ...(error ? { error: error instanceof Error ? error.message : String(error) } : {}),
  };
};

const conversation = (
  history: TurnOrchestratorInput['history'],
): Array<{ role: 'user' | 'assistant'; content: string }> =>
  history.flatMap(({ role, content }) =>
    role === 'user' || role === 'assistant' ? [{ role, content }] : [],
  );

export class TurnOrchestrator {
  static async run(
    input: TurnOrchestratorInput,
    options: TurnOrchestratorOptions = {},
  ): Promise<TurnOutcome> {
    const requestStartedAt = performance.now();
    const preprocessStartedAt = performance.now();
    const rawCanonical = QueryPreprocessingService.process(input.query);
    PipelineTrace.stage(
      'PREPROCESS',
      '🧹',
      {
        canonicalQuery: rawCanonical.originalQuery,
        normalizedQuery: rawCanonical.normalizedQuery,
        language: rawCanonical.language,
      },
      preprocessStartedAt,
    );
    const conversationState = ConversationStateService.applyAnswerPreferences(
      input.state,
      input.query,
    );
    const resolverStartedAt = performance.now();
    const resolution = (options.resolveConversation ?? ConversationContextService.resolve)(
      rawCanonical,
      conversationState,
    );
    const canonical =
      resolution.resolvedQuery === rawCanonical.originalQuery
        ? rawCanonical
        : QueryPreprocessingService.process(resolution.resolvedQuery);
    PipelineTrace.stage(
      'CONVERSATION RESOLVER',
      '🧩',
      {
        rawQuery: resolution.rawQuery,
        resolvedQuery: resolution.resolvedQuery,
        resolvedEntities: resolution.resolvedEntities.map(({ name }) => name),
        resolvedConstraints: resolution.resolvedConstraints,
        conversationReferences: resolution.conversationReferences,
        referenceSource: [
          ...new Set(resolution.conversationReferences.map(({ source }) => source)),
        ],
        recommendationSeedMovie: resolution.recommendationSeedMovie,
        confidence: resolution.confidence,
      },
      resolverStartedAt,
    );
    let analysis: QueryAnalysisResult;
    let plan: QueryPlan;

    try {
      const analysisStartedAt = performance.now();
      analysis = options.analyze
        ? await options.analyze(canonical, resolution)
        : await QueryAnalysisEngine.analyze(canonical, undefined, resolution);
      PipelineTrace.stage(
        'QUERY ANALYSIS',
        '🧠',
        {
          intent: analysis.intent,
          task: analysis.task,
          emotion: analysis.emotion,
          sentiment: analysis.sentiment,
          confidence: analysis.confidence,
          intentConfidence: analysis.intentConfidence,
          emotionConfidence: analysis.emotionConfidence,
          deterministicConfidence: analysis.deterministicConfidence,
          overallConfidence: analysis.overallConfidence,
          entities: analysis.entities,
          constraints: analysis.constraints,
          retrievalStrategy: analysis.retrievalStrategy,
        },
        analysisStartedAt,
      );

      const plannerStartedAt = performance.now();
      plan = (options.plan ?? TaskPlanner.plan)(canonical, analysis);
      PipelineTrace.stage(
        'TASK PLANNER',
        '📋',
        {
          operationsSelected: plan.executionPlan.operations.map(({ type }) => type),
        },
        plannerStartedAt,
      );
    } catch (error) {
      PipelineTrace.failure('QUERY_ANALYSIS_OR_TASK_PLANNER', error, requestStartedAt);

      return outcome(
        'PLANNING_FAILURE',
        input,
        null,
        INSUFFICIENT_EVIDENCE_RESPONSE,
        null,
        conversationState,
        error,
      );
    }

    let retrieval: RetrievalEngineResult;
    try {
      const retrievalStartedAt = performance.now();
      retrieval = await (options.retrieve ?? RetrievalEngine.retrieve)(
        canonical,
        analysis,
      );
      PipelineTrace.stage(
        'RETRIEVAL',
        '🔍',
        {
          retrievalStrategy: retrieval.strategy,
          numberOfDocuments: retrieval.totalChunks,
          topResults: retrieval.chunks.slice(0, 5).map((chunk) => ({
            title: chunk.section ?? chunk.source,
            score: chunk.score,
          })),
          retrievalTimeMs: retrieval.retrievalTimeMs,
        },
        retrievalStartedAt,
      );
    } catch (error) {
      PipelineTrace.failure('RETRIEVAL', error, requestStartedAt);

      return outcome(
        'RETRIEVAL_FAILURE',
        input,
        plan,
        INSUFFICIENT_EVIDENCE_RESPONSE,
        null,
        conversationState,
        error,
      );
    }

    const execution = executionResult(retrieval, analysis);
    const deterministicState = ConversationStateService.updateAfterExecution(
      conversationState,
      plan,
      execution,
      analysis,
    );

    try {
      const contextStartedAt = performance.now();
      const context = await (
        options.assembleContext ??
        ((query, result, retrieved, turn) =>
          ContextAssemblyEngine.assemble(query, result, {
            retrieval: retrieved,
            conversation: conversation(turn.history),
          }))
      )(canonical, analysis, retrieval, input);
      PipelineTrace.stage(
        'CONTEXT',
        '📚',
        {
          numberOfChunks: context.totalBlocks,
          estimatedTokens: context.estimatedTokens,
          contextTimeMs: context.processingTimeMs,
        },
        contextStartedAt,
      );

      const promptStartedAt = performance.now();
      const prompt = (options.assemblePrompt ?? PromptAssemblyEngine.assemble)(
        canonical,
        analysis,
        context,
      );
      PipelineTrace.stage(
        'PROMPT',
        '🤖',
        {
          promptTemplate: prompt.template,
          promptSize: prompt.estimatedTokens,
        },
        promptStartedAt,
      );

      const generationStartedAt = performance.now();
      const generation = options.generatePrompt
        ? await options.generatePrompt(prompt)
        : await LLMGenerationEngine.generate(prompt);
      PipelineTrace.stage(
        'GENERATION',
        '💡',
        {
          llmProvider: generation.provider,
          model: generation.model,
          generationTimeMs: generation.generationTimeMs,
          inputTokens: generation.inputTokens,
          outputTokens: generation.outputTokens,
        },
        generationStartedAt,
      );

      const responseStartedAt = performance.now();
      const response = (
        options.postprocess ??
        ((generated, retrieved, result) =>
          ResponsePostProcessingEngine.process({
            generation: generated,
            sources: retrieved.chunks.map((chunk) => ({
              id: chunk.id,
              source: chunk.source,
              ...(chunk.section ? { section: chunk.section } : {}),
            })),
            metadata: {
              intent: result.intent,
              task: result.task,
              emotion: result.emotion,
              confidence: result.confidence,
              retrievalStrategy: result.retrievalStrategy,
            },
          }))
      )(generation, retrieval, analysis);
      PipelineTrace.stage(
        'RESPONSE',
        '📤',
        {
          finalResponsePreview: response.message,
          totalRequestTimeMs:
            Math.round((performance.now() - requestStartedAt) * 100) / 100,
        },
        responseStartedAt,
      );
      const stateAfter = ConversationStateService.updateAfterAssistantResponse(
        deterministicState,
        plan,
        response.message,
        execution,
      );

      return outcome(
        'SUCCESS',
        input,
        plan,
        response.message,
        execution,
        stateAfter,
        undefined,
        generation,
      );
    } catch (error) {
      PipelineTrace.failure(
        'CONTEXT_PROMPT_GENERATION_OR_RESPONSE',
        error,
        requestStartedAt,
      );

      return outcome(
        'GENERATION_FAILURE',
        input,
        plan,
        GENERATION_FAILURE_RESPONSE,
        execution,
        deterministicState,
        error,
      );
    }
  }

}
