import { describe, expect, it } from 'vitest';
import type { EntityResolutionRecord, EntityResolutionRepository } from '@/interfaces/entity-resolution';
import { EntityResolverService } from '@/services/entity-resolution';

const movie = (id: string, title: string, aliases: string[] = []): EntityResolutionRecord => ({
  movie: { id, title }, aliases,
});
const repository = (...records: EntityResolutionRecord[]): EntityResolutionRepository => ({
  findCandidates: async () => records,
});

describe('EntityResolverService', () => {
  it.each([
    ['The Matrix', movie('1', 'The Matrix'), 'EXACT_TITLE'],
    ['matrix', movie('1', 'Matrix'), 'CASE_INSENSITIVE_TITLE'],
    ['Mission Impossible Fallout', movie('2', 'Mission: Impossible – Fallout'), 'PUNCTUATION_INSENSITIVE_TITLE'],
  ])('resolves %s with the expected matching strategy', async (entity, record, strategy) => {
    await expect(EntityResolverService.resolve(entity, repository(record))).resolves.toMatchObject({ resolved: true, movieId: record.movie.id, strategy });
  });

  it('resolves an unambiguous franchise prefix', async () => {
    const result = await EntityResolverService.resolve('Harry Potter', repository(movie('1', 'Harry Potter and the Prisoner of Azkaban')));
    expect(result).toMatchObject({ resolved: true, movieId: '1', strategy: 'PREFIX_MATCH' });
    expect(result.confidence).toBeGreaterThan(0.88);
  });

  it('resolves exact aliases', async () => {
    await expect(EntityResolverService.resolve('LOTR Return of the King', repository(movie('1', 'The Lord of the Rings: The Return of the King', ['LOTR Return of the King'])))).resolves.toMatchObject({ resolved: true, strategy: 'EXACT_ALIAS' });
  });

  it('resolves partial titles by bounded token similarity', async () => {
    await expect(EntityResolverService.resolve('Spider Verse', repository(movie('1', 'Spider-Man: Into the Spider-Verse')))).resolves.toMatchObject({ resolved: true, strategy: 'TOKEN_SIMILARITY' });
  });

  it('requires clarification for similarly ranked franchise candidates', async () => {
    const result = await EntityResolverService.resolve('Batman', repository(movie('1', 'Batman Begins'), movie('2', 'Batman Returns')));
    expect(result).toMatchObject({ resolved: false, needsClarification: true });
    expect(result.candidates).toHaveLength(2);
  });

  it('requires clarification for a franchise name shared by multiple titled films', async () => {
    const result = await EntityResolverService.resolve(
      'Lord of the Rings',
      repository(
        movie('1', 'The Lord of the Rings: The Fellowship of the Ring'),
        movie('2', 'The Lord of the Rings: The Two Towers'),
        movie('3', 'The Lord of the Rings: The Return of the King'),
      ),
    );

    expect(result).toMatchObject({
      resolved: false,
      needsClarification: true,
      strategy: 'TOKEN_SIMILARITY',
    });
    expect(result.candidates).toHaveLength(3);
  });

  it('returns an unresolved result when there are no candidates', async () => {
    await expect(EntityResolverService.resolve('Unknown Film', repository())).resolves.toEqual({ resolved: false, needsClarification: false, confidence: 0, strategy: null, candidates: [] });
  });

  it('does not let a lower-priority token match compete with an exact match', async () => {
    const result = await EntityResolverService.resolve(
      'The Matrix',
      repository(movie('1', 'The Matrix'), movie('2', 'The Matrix Reloaded')),
    );
    expect(result).toMatchObject({ resolved: true, movieId: '1', strategy: 'EXACT_TITLE' });
  });

  it('returns ranked candidate metadata when every prefix candidate exceeds the threshold', async () => {
    const result = await EntityResolverService.resolve(
      'Batman',
      repository(movie('2', 'Batman Returns'), movie('1', 'Batman Begins')),
    );
    expect(result).toMatchObject({ resolved: false, needsClarification: true });
    const candidate = result.candidates[0];
    expect(candidate?.strategy).toBe('PREFIX_MATCH');
    expect(typeof candidate?.confidence).toBe('number');
    expect(typeof candidate?.title).toBe('string');
    expect(typeof candidate?.movieId).toBe('string');
  });

  it('uses bounded fuzzy candidates only after structured matching fails', async () => {
    let fuzzyCalls = 0;
    const fuzzyRepository: EntityResolutionRepository = {
      findCandidates: async () => [],
      fuzzyTitleCandidates: async () => {
        fuzzyCalls += 1;

        return [{ ...movie('1', 'Interstellar'), fuzzyScore: 0.84 }];
      },
    };
    const result = await EntityResolverService.resolve('Interstllar', fuzzyRepository);
    expect(result).toMatchObject({ resolved: true, movieId: '1', strategy: 'FUZZY_TITLE', confidence: 0.84 });
    expect(fuzzyCalls).toBe(1);
  });

  it('rejects fuzzy candidates below the production confidence threshold', async () => {
    const fuzzyRepository: EntityResolutionRepository = {
      findCandidates: async () => [],
      fuzzyTitleCandidates: async () => [{ ...movie('1', 'Unrelated'), fuzzyScore: 0.77 }],
    };
    await expect(EntityResolverService.resolve('Something', fuzzyRepository)).resolves.toMatchObject({
      resolved: false,
      needsClarification: false,
    });
  });
});
