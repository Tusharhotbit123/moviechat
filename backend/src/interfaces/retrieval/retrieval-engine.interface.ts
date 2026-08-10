import type {
  AnalysisRetrievalStrategy,
  QueryAnalysisResult,
} from '@/interfaces/query-understanding';
import type { CanonicalQuery } from '@/services/chat/preprocessing';
import type { RetrievalFilter } from '@/interfaces/rag';

export const MIN_USABLE_RETRIEVAL_SCORE = 0.3;

export type CompactRetrievedChunk = Readonly<{
  id: string;
  documentId?: string;
  movieId?: string;
  movieTitle?: string;
  score: number;
  source: string;
  section?: string;
  text: string;
  metadata?: unknown;
}>;

export type RetrievalEngineResult = Readonly<{
  strategy: AnalysisRetrievalStrategy;
  chunks: readonly CompactRetrievedChunk[];
  retrievalTimeMs: number;
  totalChunks: number;
  confidence: number;
  diagnostics?: Readonly<{
    retrieversUsed: readonly string[];
    retrieverResultCounts: Readonly<Record<string, number>>;
    preRerankCount: number;
    postRerankCount: number;
    usableEvidenceCount: number;
  }>;
}>;

export interface Retriever {
  readonly name: string;
  readonly supports: (strategy: AnalysisRetrievalStrategy) => boolean;
  readonly retrieve: (
    query: CanonicalQuery,
    analysis: QueryAnalysisResult,
    filter?: RetrievalFilter,
  ) => Promise<readonly CompactRetrievedChunk[]>;
}

export interface RetrievalReranker {
  readonly rerank: (
    query: CanonicalQuery,
    analysis: QueryAnalysisResult,
    chunks: readonly CompactRetrievedChunk[],
  ) => readonly CompactRetrievedChunk[];
}
