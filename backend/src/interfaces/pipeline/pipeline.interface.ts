export interface StructuredGeneration {
  answer: string;
  mentionedMovieIds: string[];
  recommendedMovieIds: string[];
  citations: string[];
  confidence: number;
}
