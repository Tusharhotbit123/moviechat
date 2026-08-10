import type { ConversationState } from '@/interfaces/conversations';
import {
  Intent,
  type AnalysisRetrievalStrategy,
  type QueryAnalysisResult,
  type QueryTask,
} from '@/interfaces/query-understanding';
import { ConversationContextService } from '@/services/chat/conversation/conversation-context.service.js';
import { ConversationStateService } from '@/services/chat/conversation/conversation-state.service.js';
import { QueryPreprocessingService } from '@/services/chat/preprocessing';
import {
  QueryAnalysisEngine,
  TaskPlanner,
} from '@/services/chat/query-understanding';
import type { QueryAnalysisDependencies } from '@/services/chat/query-understanding/query-analysis.service.js';
import type {
  BenchmarkTurn,
  EvaluationActual,
  MovieChatBenchmark,
} from './evaluation.types.js';
import type { EvaluationAdapter } from './evaluation-runner.js';

const offlineAnalysis: QueryAnalysisDependencies = {
  classifyIntent: async () => ({
    label: Intent.GENERAL_CHAT,
    confidence: 0,
    rankings: Object.freeze([]),
  }),
  classifyEmotion: async () => ({ label: 'neutral', confidence: 1 }),
};

const capabilityFor = (intent: Intent): EvaluationActual['capability'] => {
  if (intent === Intent.GENERAL_CHAT) return 'GENERAL_CHAT';
  if (intent === Intent.COMPARISON) return 'COMPARISON';
  if (intent === Intent.RECOMMENDATION || intent === Intent.LIST_RECOMMENDATION)
    return 'RECOMMENDATIONS';
  if (intent === Intent.SIMILAR_MOVIES || intent === Intent.DISCOVERY) return 'DISCOVERY';

  return 'MOVIE_KNOWLEDGE';
};

const answerTypeFor = (task: QueryTask): EvaluationActual['answerType'] => {
  switch (task) {
    case 'GREETING':
    case 'CASUAL_CONVERSATION':
      return 'GENERAL_CHAT';
    case 'MOVIE_RECOMMENDATION':
      return 'RECOMMENDATION';
    case 'MOVIE_COMPARISON':
      return 'COMPARISON';
    case 'DATABASE_STATISTICS':
      return 'SEARCH_RESULTS';
    case 'METADATA_QUERY':
      return 'FACT';
    case 'RAG_QUESTION':
      return 'SUMMARY';
    case 'FOLLOW_UP_CONVERSATION':
    case 'UNKNOWN_QUERY':
      return 'UNKNOWN';
  }
};

const retrievalRouteFor = (
  strategy: AnalysisRetrievalStrategy,
): EvaluationActual['retrievalRoute'] => {
  switch (strategy) {
    case 'NONE':
    case 'MEMORY':
      return ['NONE'];
    case 'SEMANTIC':
      return ['VECTOR'];
    case 'KEYWORD':
    case 'EXACT_ENTITY':
      return ['STRUCTURED'];
    case 'HYBRID':
      return ['STRUCTURED', 'VECTOR'];
  }
};

const knowledgeDomainsFor = (
  analysis: QueryAnalysisResult,
): EvaluationActual['knowledgeDomains'] => {
  if (analysis.task === 'MOVIE_RECOMMENDATION') return ['SIMILAR_MOVIES'];
  if (analysis.task === 'MOVIE_COMPARISON') return ['METADATA'];
  if (analysis.task === 'DATABASE_STATISTICS') return ['METADATA'];
  if (analysis.task === 'METADATA_QUERY') return ['METADATA'];
  if (analysis.task === 'RAG_QUESTION') return ['DETAILED_SUMMARY'];

  return [];
};

export class DeterministicEvaluationAdapter implements EvaluationAdapter {
  private readonly states = new Map<string, ConversationState>();

  async evaluate(
    benchmark: MovieChatBenchmark,
    turn: BenchmarkTurn,
    _turnIndex: number,
  ): Promise<EvaluationActual> {
    const startedAt = performance.now();
    const previous = this.states.get(benchmark.id) ?? ConversationStateService.empty();
    const state = ConversationStateService.applyAnswerPreferences(previous, turn.query);
    const rawCanonical = QueryPreprocessingService.process(turn.query);
    const resolution = ConversationContextService.resolve(rawCanonical, state);
    const canonical =
      resolution.resolvedQuery === rawCanonical.originalQuery
        ? rawCanonical
        : QueryPreprocessingService.process(resolution.resolvedQuery);
    const plannerStartedAt = performance.now();
    const analysis = await QueryAnalysisEngine.analyze(
      canonical,
      offlineAnalysis,
      resolution,
    );
    const plan = TaskPlanner.plan(canonical, analysis);
    const plannerMs = performance.now() - plannerStartedAt;
    const nextState = ConversationStateService.updateAfterExecution(
      state,
      plan,
      undefined,
      analysis,
    );
    this.states.set(benchmark.id, nextState);
    const entities = analysis.entities.map(({ normalizedValue }) => normalizedValue);

    return {
      capability: capabilityFor(analysis.intent),
      intent: analysis.intent,
      entities,
      relationships: [],
      retrievalRoute: retrievalRouteFor(analysis.retrievalStrategy),
      knowledgeDomains: knowledgeDomainsFor(analysis),
      answerType: answerTypeFor(analysis.task),
      constraints: analysis.constraints,
      movies: entities,
      recommendations: [],
      citations: [],
      supportedCitationIds: [],
      unsupportedClaims: 0,
      factualClaims: 0,
      memoryEntities: nextState.activeEntities,
      resolvedPronouns: resolution.conversationReferences
        .filter(({ status }) => status === 'RESOLVED')
        .map(({ reference: value }) => value),
      preferencesPreserved:
        JSON.stringify(nextState.answerPreferences) ===
        JSON.stringify(state.answerPreferences),
      cacheHit: false,
      latencyMs: performance.now() - startedAt,
      plannerMs,
      retrievalMs: 0,
      composerMs: 0,
      llmMs: 0,
      tokens: 0,
      plannerBypassed: true,
      plannerRetries: 0,
      plannerFallback: false,
      promptSize: 0,
      evidenceCount: 0,
      promptReductionPercent: 0,
    };
  }
}
