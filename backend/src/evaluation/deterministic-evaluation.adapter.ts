import type { ConversationContextEntry } from '@/interfaces/conversations';
import {
  Intent,
  type QueryUnderstanding,
  type QueryTask,
} from '@/interfaces/query-understanding';
import { ConversationContextService } from '@/services/chat/conversation/conversation-context.service.js';
import { QueryPreprocessingService } from '@/services/chat/preprocessing';
import { QueryUnderstandingService } from '@/services/chat/query-understanding';
import { NlpQueryAnalyzer } from '@/services/chat/query-understanding/nlp-query-analyzer.service.js';
import type {
  BenchmarkTurn,
  EvaluationActual,
  MovieChatBenchmark,
} from './evaluation.types.js';
import type { EvaluationAdapter } from './evaluation-runner.js';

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
      return 'GENERAL_CHAT';
    case 'MOVIE_RECOMMENDATION':
      return 'RECOMMENDATION';
    case 'MOVIE_COMPARISON':
      return 'COMPARISON';
    case 'METADATA_QUERY':
      return 'FACT';
    case 'RAG_QUESTION':
      return 'SUMMARY';
    case 'FOLLOW_UP_CONVERSATION':
      return 'UNKNOWN';
  }
};

const retrievalRouteFor = (
  understanding: QueryUnderstanding,
): EvaluationActual['retrievalRoute'] => {
  if (
    understanding.intent === Intent.GENERAL_CHAT ||
    understanding.intent === Intent.CLARIFICATION
  )
    return ['NONE'];
  if (understanding.intent === Intent.DISCOVERY) return ['STRUCTURED'];
  if (
    understanding.intent === Intent.ENTITY_INFO &&
    understanding.entities.length > 0 &&
    understanding.entities.every(({ type }) => type === 'MOVIE')
  )
    return ['STRUCTURED'];

  return ['STRUCTURED', 'VECTOR'];
};

const knowledgeDomainsFor = (
  understanding: QueryUnderstanding,
): EvaluationActual['knowledgeDomains'] => {
  if (understanding.task === 'MOVIE_RECOMMENDATION') return ['SIMILAR_MOVIES'];
  if (understanding.task === 'MOVIE_COMPARISON') return ['METADATA'];
  if (understanding.task === 'METADATA_QUERY') return ['METADATA'];
  if (understanding.task === 'RAG_QUESTION') return ['DETAILED_SUMMARY'];

  return [];
};

const memoryEntitiesFor = (context: readonly ConversationContextEntry[]): string[] => [
  ...new Set([
    ...context.flatMap(({ entities }) => entities.map(({ name }) => name)),
    ...context.flatMap(({ groups }) => groups.flatMap(({ members }) => members)),
  ]),
];

export class DeterministicEvaluationAdapter implements EvaluationAdapter {
  private readonly contexts = new Map<string, readonly ConversationContextEntry[]>();

  async evaluate(
    benchmark: MovieChatBenchmark,
    turn: BenchmarkTurn,
    _turnIndex: number,
  ): Promise<EvaluationActual> {
    const startedAt = performance.now();
    const context = this.contexts.get(benchmark.id) ?? [];
    const rawCanonical = QueryPreprocessingService.process(turn.query);
    const currentTurnAnalysis = NlpQueryAnalyzer.analyze(rawCanonical.originalQuery);
    const resolution = ConversationContextService.resolve(
      rawCanonical,
      currentTurnAnalysis,
      context,
    );
    const canonical =
      resolution.resolvedQuery === rawCanonical.originalQuery
        ? rawCanonical
        : QueryPreprocessingService.process(resolution.resolvedQuery);
    const plannerStartedAt = performance.now();
    const understanding = await QueryUnderstandingService.understand(
      canonical,
      { classifyIntent: async () => turn.expected.intent },
      resolution,
      currentTurnAnalysis,
    );
    const plannerMs = performance.now() - plannerStartedAt;
    const nextEntry = ConversationContextService.createEntry(understanding);
    const nextContext = nextEntry ? [nextEntry, ...context].slice(0, 6) : context;
    this.contexts.set(benchmark.id, nextContext);
    const entities = understanding.entities.map(({ name }) => name);

    return {
      capability: capabilityFor(understanding.intent),
      intent: understanding.intent,
      entities,
      relationships: [],
      retrievalRoute: retrievalRouteFor(understanding),
      knowledgeDomains: knowledgeDomainsFor(understanding),
      answerType: answerTypeFor(understanding.task),
      constraints: understanding.filters,
      movies: entities,
      recommendations: [],
      citations: [],
      supportedCitationIds: [],
      unsupportedClaims: 0,
      factualClaims: 0,
      memoryEntities: memoryEntitiesFor(nextContext),
      resolvedPronouns: resolution.conversationReferences
        .filter(({ status }) => status === 'RESOLVED')
        .map(({ reference: value }) => value),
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
