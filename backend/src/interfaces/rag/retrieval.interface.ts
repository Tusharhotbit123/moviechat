import type { QueryFilters } from '@/interfaces/query-understanding';

export interface RetrievalFilter {
  sourceTypes?: string[];
  movieIds?: string[];
  sections?: string[];
  constraints?: QueryFilters;
}
export interface RetrievedChunk {
  id: string;
  documentId: string;
  movieId?: string | null;
  title: string;
  content: string;
  sourceUri: string;
  score: number;
  metadata: unknown;
}
