import { describe, expect, it } from 'vitest';
import type { ExecutionResult } from '@/interfaces/execution';
import { GroundingValidator } from '@/services/pipeline';

const execution = (content: string): ExecutionResult => ({
  structuredData: { movies: [{ id: 'movie-1', title: 'Interstellar' }] },
  documents: [{
    id: 'chunk-1',
    documentId: 'document-1',
    title: 'Interstellar',
    content,
    sourceUri: 'catalog',
    score: 1,
    metadata: { movieId: 'movie-1' },
  }],
  metadata: {},
  evidence: {
    items: [],
    structuredData: {},
    confidence: 1,
    metadata: {},
  },
});

describe('production grounding validation', () => {
  it('accepts factual claims supported by cited evidence', () => {
    const result = GroundingValidator.validate({
      answer: 'Interstellar was directed by Christopher Nolan.',
      mentionedMovieIds: ['movie-1'],
      recommendedMovieIds: [],
      citations: ['chunk-1'],
      confidence: 1,
    }, execution('Interstellar is a film directed by Christopher Nolan.'));

    expect(result.valid).toBe(true);
    expect(result.factualClaims).toBe(1);
    expect(result.unsupportedClaims).toEqual([]);
  });

  it('fails claims that have valid citation ids but no supporting evidence', () => {
    const result = GroundingValidator.validate({
      answer: 'Interstellar was directed by Steven Spielberg.',
      mentionedMovieIds: ['movie-1'],
      recommendedMovieIds: [],
      citations: ['chunk-1'],
      confidence: 1,
    }, execution('Interstellar is a film directed by Christopher Nolan.'));

    expect(result.valid).toBe(false);
    expect(result.unsupportedClaims).toEqual([
      'Interstellar was directed by Steven Spielberg.',
    ]);
  });

  it('fails factual claims with no citation', () => {
    const result = GroundingValidator.validate({
      answer: 'Interstellar was released in 2014.',
      mentionedMovieIds: [],
      recommendedMovieIds: [],
      citations: [],
      confidence: 1,
    }, execution('Interstellar was released in 2014.'));

    expect(result.valid).toBe(false);
    expect(result.unsupportedClaims).toHaveLength(1);
  });
});
