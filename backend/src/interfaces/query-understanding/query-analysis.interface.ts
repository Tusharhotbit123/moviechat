import type { Intent } from './query-plan.interface.js';
import type { QueryEntity } from './query-entity.interface.js';

export type QuerySentiment = 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE';
export type AnalysisRetrievalStrategy =
  'NONE' | 'SEMANTIC' | 'KEYWORD' | 'HYBRID' | 'EXACT_ENTITY' | 'MEMORY';

export const QUERY_TASKS = [
  'GREETING',
  'CASUAL_CONVERSATION',
  'MOVIE_RECOMMENDATION',
  'MOVIE_COMPARISON',
  'DATABASE_STATISTICS',
  'METADATA_QUERY',
  'FOLLOW_UP_CONVERSATION',
  'RAG_QUESTION',
  'UNKNOWN_QUERY',
] as const;

export type QueryTask = (typeof QUERY_TASKS)[number];

export type QueryAnalysisResult = Readonly<{
  intent: Intent;
  task: QueryTask;
  emotion: string;
  sentiment: QuerySentiment;
  entities: readonly QueryEntity[];
  constraints: Readonly<Record<string, string | number | boolean | readonly string[]>>;
  retrievalStrategy: AnalysisRetrievalStrategy;
  intentConfidence: number;
  emotionConfidence: number;
  deterministicConfidence: number;
  overallConfidence: number;
  /** Backward-compatible alias for overallConfidence. */
  confidence: number;
}>;
