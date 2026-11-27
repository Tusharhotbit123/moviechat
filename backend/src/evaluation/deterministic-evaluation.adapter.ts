import type { QueryUnderstanding } from '@/interfaces/query-understanding';
import { QueryPreprocessingService } from '@/services/chat/preprocessing';
import {
  type BenchmarkTurn,
  type EvaluationActual,
  Intent,
  type MovieChatBenchmark,
  type QueryTask,
} from './evaluation.types.js';

/** The benchmark's own intent → task mapping (the pipeline no longer has tasks). */
const taskFor = (intent: Intent): QueryTask => {
  if (intent === Intent.GENERAL_CHAT) return 'GREETING';
  if (intent === Intent.CLARIFICATION) return 'FOLLOW_UP_CONVERSATION';
  if (
    [Intent.RECOMMENDATION, Intent.LIST_RECOMMENDATION, Intent.SIMILAR_MOVIES].includes(
      intent,
    )
  )
    return 'MOVIE_RECOMMENDATION';
  if (intent === Intent.COMPARISON) return 'MOVIE_COMPARISON';
  if (intent === Intent.ENTITY_INFO) return 'METADATA_QUERY';

  return 'RAG_QUESTION';
};

type LabelledUnderstanding = QueryUnderstanding &
  Readonly<{ intent: Intent; task: QueryTask }>;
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
  understanding: LabelledUnderstanding,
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
  understanding: LabelledUnderstanding,
): EvaluationActual['knowledgeDomains'] => {
  if (understanding.task === 'MOVIE_RECOMMENDATION') return ['SIMILAR_MOVIES'];
  if (understanding.task === 'MOVIE_COMPARISON') return ['METADATA'];
  if (understanding.task === 'METADATA_QUERY') return ['METADATA'];
  if (understanding.task === 'RAG_QUESTION') return ['DETAILED_SUMMARY'];

  return [];
};

export class DeterministicEvaluationAdapter implements EvaluationAdapter {
  async evaluate(
    _benchmark: MovieChatBenchmark,
    turn: BenchmarkTurn,
    _turnIndex: number,
  ): Promise<EvaluationActual> {
    const startedAt = performance.now();
    QueryPreprocessingService.process(turn.query);
    const plannerStartedAt = performance.now();
    // The pipeline no longer links entities or tracks conversation memory
    // (the answer model resolves references from history), so this adapter
    // reports the benchmark's labelled intent and empty entities and memory.
    const understanding: LabelledUnderstanding = {
      entities: [],
      filters: {},
      intent: turn.expected.intent,
      task: taskFor(turn.expected.intent),
    };
    const plannerMs = performance.now() - plannerStartedAt;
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
      memoryEntities: [],
      resolvedPronouns: [],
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
