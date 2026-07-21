export interface RetrievalFilter {
  sourceTypes?: string[];
  tmdbId?: number;
}
export interface RetrievedChunk {
  id: string;
  documentId: string;
  title: string;
  content: string;
  sourceUri: string;
  score: number;
  metadata: unknown;
}
