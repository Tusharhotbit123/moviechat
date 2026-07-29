import type { MovieQueryEntity } from './movie-query-ir.interface.js';
import type { Intent } from './query-plan.interface.js';

export type QuerySentiment = 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE';
export type AnalysisRetrievalStrategy =
  'NONE' | 'SEMANTIC' | 'KEYWORD' | 'HYBRID' | 'EXACT_ENTITY' | 'MEMORY';

export type QueryTask =
  | 'GREETING'
  | 'CASUAL_CONVERSATION'
  | 'MOVIE_RECOMMENDATION'
  | 'MOVIE_COMPARISON'
  | 'DATABASE_STATISTICS'
  | 'METADATA_QUERY'
  | 'FOLLOW_UP_CONVERSATION'
  | 'RAG_QUESTION'
  | 'UNKNOWN_QUERY';

export type QueryAnalysisResult = Readonly<{
  intent: Intent;
  task: QueryTask;
  emotion: string;
  sentiment: QuerySentiment;
  entities: readonly MovieQueryEntity[];
  constraints: Readonly<Record<string, string | number | boolean | readonly string[]>>;
  retrievalStrategy: AnalysisRetrievalStrategy;
  intentConfidence: number;
  emotionConfidence: number;
  deterministicConfidence: number;
  overallConfidence: number;
  /** Backward-compatible alias for overallConfidence. */
  confidence: number;
}>;
