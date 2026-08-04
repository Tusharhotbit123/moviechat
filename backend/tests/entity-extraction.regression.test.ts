import { describe, expect, it, vi } from 'vitest';
import { QueryPreprocessingService } from '@/services/preprocessing';
import {
  AnalysisEntityExtractor,
  NlpQueryAnalyzer,
  QueryAnalysisEngine,
} from '@/services/query-understanding';

const classifiers = {
  classifyIntent: async () => ({ label: 'MOVIE_FACT', confidence: 0.95 }),
  classifyEmotion: async () => ({ label: 'neutral', confidence: 0.99 }),
};

describe('high-precision deterministic entity extraction', () => {
  it('extracts and catalog-validates an unquoted title from a plot request', async () => {
    const resolveEntityCandidates = vi.fn(async () => [{
      requestedValue: 'Interstellar',
      normalizedValue: 'Interstellar',
      type: 'MOVIE' as const,
      resolvedId: 'movie-interstellar',
      confidence: 1,
    }]);
    const result = await QueryAnalysisEngine.analyze(
      QueryPreprocessingService.process('Give me the plot of Interstellar.'),
      { ...classifiers, resolveEntityCandidates },
    );

    expect(resolveEntityCandidates).toHaveBeenCalledOnce();
    expect(resolveEntityCandidates).toHaveBeenCalledWith(['Interstellar'], {
      interstellar: ['MOVIE'],
    });
    expect(result.entities).toEqual([{
      type: 'MOVIE',
      value: 'Interstellar',
      normalizedValue: 'Interstellar',
      confidence: 0.96,
      resolvedId: 'movie-interstellar',
    }]);
  });

  it('resolves a movie-list modifier as a person and preserves the credited role', async () => {
    const result = await QueryAnalysisEngine.analyze(
      QueryPreprocessingService.process('Recommend Christopher Nolan movies.'),
      {
        ...classifiers,
        resolveEntityCandidates: async () => [{
          requestedValue: 'Christopher Nolan',
          normalizedValue: 'Christopher Nolan',
          type: 'DIRECTOR',
          resolvedId: 'person-nolan',
          confidence: 1,
        }],
      },
    );

    expect(result.entities[0]).toMatchObject({
      type: 'DIRECTOR',
      normalizedValue: 'Christopher Nolan',
    });
    expect(result.constraints.director).toBe('Christopher Nolan');
  });

  it.each([
    ['Movies from the 1990s.', { year: { gte: 1990, lte: 1999 } }],
    ['Best sci-fi movies.', { genre: ['Science Fiction'] }],
    ['Best Korean movies.', { language: 'Korean' }],
  ])('extracts constraints without inventing a title: %s', (query, constraints) => {
    const analysis = NlpQueryAnalyzer.analyze(query);

    expect(analysis.entityCandidates).toEqual([]);
    expect(analysis.constraints).toMatchObject(constraints);
  });

  it.each([
    'Introduce yourself.',
    'Talk like a game guide.',
    'Give me something thoughtful.',
    'Explain quantum mechanics.',
  ])('does not promote ordinary English to a movie title: %s', (query) => {
    const analysis = NlpQueryAnalyzer.analyze(query);

    expect(AnalysisEntityExtractor.extract(analysis)).toEqual([]);
  });

  it('supports quoted titles and validates them against the catalog', () => {
    const analysis = NlpQueryAnalyzer.analyze('What did you think of “The Green Knight”?');

    expect(analysis.entityCandidates).toEqual([expect.objectContaining({
      value: 'The Green Knight',
      source: 'QUOTED',
      requiresCatalogValidation: true,
    })]);
    expect(AnalysisEntityExtractor.extract(analysis, [{
      requestedValue: 'The Green Knight',
      normalizedValue: 'The Green Knight',
      type: 'MOVIE',
      resolvedId: 'movie-green-knight',
      confidence: 1,
    }])).toEqual([expect.objectContaining({
      type: 'MOVIE',
      normalizedValue: 'The Green Knight',
    })]);
  });

  it('keeps complete multi-word unquoted titles and normalizes aliases through the catalog', () => {
    const analysis = NlpQueryAnalyzer.analyze(
      'What is Eternal Sunshine of the Spotless Mind about?',
    );
    const entities = AnalysisEntityExtractor.extract(analysis, [{
      requestedValue: 'Eternal Sunshine of the Spotless Mind',
      normalizedValue: 'Eternal Sunshine of the Spotless Mind',
      type: 'MOVIE',
      resolvedId: 'movie-esotsm',
      confidence: 1,
    }]);

    expect(entities[0]?.normalizedValue).toBe('Eternal Sunshine of the Spotless Mind');
  });

  it('extracts a title from an overview request', () => {
    const analysis = NlpQueryAnalyzer.analyze('Give me an overview of The Matrix.');

    expect(analysis.entityCandidates).toContainEqual(expect.objectContaining({
      value: 'The Matrix',
      hintedTypes: ['MOVIE'],
      requiresCatalogValidation: true,
    }));
  });

  it('does not treat a year embedded in a movie title as a release-year filter', () => {
    const analysis = NlpQueryAnalyzer.analyze('Why was 2001: A Space Odyssey chosen?');

    expect(analysis.constraints).not.toHaveProperty('year');
  });

  it('extracts a trailing movie title from a factual question', () => {
    const analysis = NlpQueryAnalyzer.analyze(
      'What supernatural powers does Cooper gain in Interstellar?',
    );

    expect(analysis.entityCandidates).toContainEqual(expect.objectContaining({
      value: 'Interstellar',
      hintedTypes: ['MOVIE'],
    }));
  });

  it('keeps both comparison titles when a second task follows', () => {
    const analysis = NlpQueryAnalyzer.analyze(
      'Compare Interstellar and Arrival, then recommend which one to watch.',
    );

    expect(analysis.entityCandidates.map(({ value }) => value)).toEqual([
      'Interstellar',
      'Arrival',
    ]);
  });

  it('normalizes a supported franchise abbreviation deterministically', () => {
    const analysis = NlpQueryAnalyzer.analyze('List the LOTR movies in release order.');

    expect(analysis.entityCandidates).toContainEqual(expect.objectContaining({
      value: 'The Lord of the Rings',
      hintedTypes: ['FRANCHISE'],
      requiresCatalogValidation: false,
    }));
  });

  it('rejects an unquoted title candidate when the catalog cannot validate it', () => {
    const analysis = NlpQueryAnalyzer.analyze('Tell me about Ordinary English Words.');

    expect(analysis.entityCandidates).toHaveLength(1);
    expect(AnalysisEntityExtractor.extract(analysis, [])).toEqual([]);
  });

  it.each([
    ['movies from the Star Wars franchise', 'FRANCHISE', 'Star Wars'],
    ['movies by Warner Bros. Pictures', 'STUDIO', 'Warner Bros. Pictures'],
    ['films from studio A24', 'STUDIO', 'A24'],
    ['Pixar movies', 'STUDIO', 'Pixar'],
    ['A24 films', 'STUDIO', 'A24'],
    ['movies directed by Bong Joon Ho', 'DIRECTOR', 'Bong Joon Ho'],
    ['movies starring Frances McDormand', 'ACTOR', 'Frances McDormand'],
  ])('extracts explicitly typed multi-word entities: %s', (query, type, value) => {
    const analysis = NlpQueryAnalyzer.analyze(query);
    const candidate = analysis.entityCandidates.find(({ value: candidateValue }) =>
      candidateValue === value,
    );
    const entities = AnalysisEntityExtractor.extract(analysis, candidate ? [{
      requestedValue: value,
      normalizedValue: value,
      type: type as 'FRANCHISE' | 'STUDIO' | 'DIRECTOR' | 'ACTOR',
      resolvedId: `catalog-${value}`,
      confidence: 1,
    }] : []);

    expect(entities).toContainEqual(expect.objectContaining({ type, normalizedValue: value }));
  });

  it('validates multiple ambiguous titles in one catalog call', async () => {
    const resolveEntityCandidates = vi.fn(async (values: readonly string[]) =>
      values.map((value, index) => ({
        requestedValue: value,
        normalizedValue: value,
        type: 'MOVIE' as const,
        resolvedId: `movie-${index}`,
        confidence: 1,
      })));

    const result = await QueryAnalysisEngine.analyze(
      QueryPreprocessingService.process('Compare The Godfather and The Godfather Part II.'),
      { ...classifiers, resolveEntityCandidates },
    );

    expect(resolveEntityCandidates).toHaveBeenCalledOnce();
    expect(resolveEntityCandidates).toHaveBeenCalledWith([
      'The Godfather',
      'The Godfather Part II',
    ], {
      'the godfather': ['MOVIE'],
      'the godfather part ii': ['MOVIE'],
    });
    expect(result.entities).toHaveLength(2);
  });
});
