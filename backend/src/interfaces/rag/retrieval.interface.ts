export interface RetrievalFilter {
  sourceTypes?: string[];
  movieIds?: string[];
  sections?: string[];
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
