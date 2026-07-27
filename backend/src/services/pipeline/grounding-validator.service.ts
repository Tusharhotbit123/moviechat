import type { StructuredGeneration } from '@/interfaces/pipeline';
import type { ExecutionResult } from '@/interfaces/execution';

export interface GroundingValidation {
  valid: boolean;
  invalidCitations: string[];
  invalidMovieIds: string[];
}

export class GroundingValidator {
  static validate(
    generation: StructuredGeneration,
    execution: ExecutionResult,
  ): GroundingValidation {
    const chunkIds = new Set(execution.documents.map(({ id }) => id));
    const movieIds = new Set([
      ...execution.documents.map(({ metadata }) =>
        String((metadata as Record<string, unknown>).movieId ?? '')),
      ...(Array.isArray(execution.structuredData.movies)
        ? execution.structuredData.movies.map((movie) =>
          String((movie as Record<string, unknown>).id
            ?? (movie as Record<string, unknown>).movieId ?? ''))
        : []),
    ].filter(Boolean));
    const invalidCitations = generation.citations.filter((id) => !chunkIds.has(id));
    const invalidMovieIds = [
      ...generation.mentionedMovieIds,
      ...generation.recommendedMovieIds,
    ].filter((id) => !movieIds.has(id));

    return {
      valid: !invalidCitations.length && !invalidMovieIds.length,
      invalidCitations,
      invalidMovieIds,
    };
  }
}
