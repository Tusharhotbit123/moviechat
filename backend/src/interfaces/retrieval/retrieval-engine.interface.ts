import type { QueryUnderstanding } from '@/interfaces/query-understanding';
import type { CanonicalQuery } from '@/services/chat/preprocessing';
import type { RetrievalFilter } from '@/interfaces/rag';

export const MIN_USABLE_RETRIEVAL_SCORE = 0.3;
export type RetrievalStrategy =
  'NONE' | 'SEMANTIC' | 'KEYWORD' | 'HYBRID' | 'EXACT_ENTITY';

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
  strategy: RetrievalStrategy;
  chunks: readonly CompactRetrievedChunk[];
  retrievalTimeMs: number;
  totalChunks: number;
  confidence: number;
  /** Best raw cosine similarity from semantic search (0–1), independent of rank fusion. */
  topSimilarity?: number;
  /** Whether the evidence is about the query: a catalog entity is linked, or similarity clears the floor. */
  relevant?: boolean;
  diagnostics?: Readonly<{
    retrieversUsed: readonly string[];
    retrieverResultCounts: Readonly<Record<string, number>>;
    /** True when filters left too little evidence and the search was repeated without them. */
    filtersRelaxed?: boolean;
    movieIds?: readonly string[];
    preRerankCount: number;
    postRerankCount: number;
    usableEvidenceCount: number;
  }>;
}>;

export interface Retriever {
  readonly name: string;
  readonly retrieve: (
    query: CanonicalQuery,
    understanding: QueryUnderstanding,
    filter?: RetrievalFilter,
  ) => Promise<readonly CompactRetrievedChunk[]>;
}

export interface RetrievalReranker {
  readonly rerank: (
    query: CanonicalQuery,
    understanding: QueryUnderstanding,
    chunks: readonly CompactRetrievedChunk[],
  ) => readonly CompactRetrievedChunk[] | Promise<readonly CompactRetrievedChunk[]>;
}
