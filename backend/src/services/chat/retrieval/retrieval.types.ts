/** A retrieved chunk as the pipeline uses it: text, where it came from, and its movie. */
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
