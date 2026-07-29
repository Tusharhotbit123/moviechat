import type { StructuredGeneration } from '@/interfaces/pipeline';
import type { ExecutionResult } from '@/interfaces/execution';

export interface GroundingValidation {
  valid: boolean;
  invalidCitations: string[];
  invalidMovieIds: string[];
  factualClaims: number;
  unsupportedClaims: string[];
}

const sentenceClaims = (answer: string): string[] =>
  answer
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) =>
      sentence.length > 12
      && /(?:\b\d{2,4}\b|\b(?:is|was|were|has|had|directed|stars?|won|cost|earned|released|runs?)\b)/i
        .test(sentence));

const meaningfulTokens = (value: string): Set<string> =>
  new Set(value.toLocaleLowerCase()
    .match(/[\p{L}\p{N}]{4,}/gu)
    ?.filter((token) => ![
      'that', 'this', 'with', 'from', 'have', 'were', 'about', 'movie',
      'film', 'their', 'there', 'which', 'would',
    ].includes(token)) ?? []);

const supportedBy = (claim: string, evidence: string[]): boolean => {
  const tokens = meaningfulTokens(claim);
  if (!tokens.size) return false;

  return evidence.some((text) => {
    const evidenceTokens = meaningfulTokens(text);
    const overlap = [...tokens].filter((token) => evidenceTokens.has(token)).length;

    return overlap >= Math.min(2, tokens.size)
      && overlap / tokens.size >= 0.6;
  });
};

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
    const cited = new Set(generation.citations);
    // Plain-string generators are retained for the legacy adapter. They cannot
    // emit citation arrays, so validate against the evidence that was actually
    // sent to that generator. Structured production generations must cite.
    const legacyGeneration = generation.confidence <= 0.5
      && generation.citations.length === 0;
    const evidence = execution.documents
      .filter(({ id }) => legacyGeneration || cited.has(id))
      .map(({ content }) => content);
    const claims = sentenceClaims(generation.answer);
    const unsupportedClaims = claims.filter((claim) =>
      !evidence.length || !supportedBy(claim, evidence));

    return {
      valid: !invalidCitations.length
        && !invalidMovieIds.length
        && !unsupportedClaims.length,
      invalidCitations,
      invalidMovieIds,
      factualClaims: claims.length,
      unsupportedClaims,
    };
  }
}
