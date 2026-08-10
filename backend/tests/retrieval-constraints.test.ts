import type { Prisma } from '@prisma/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@/config';
import type { QueryAnalysisResult, QueryConstraints } from '@/interfaces/query-understanding';
import { Intent } from '@/interfaces/query-understanding';
import { VectorRepository, buildMovieConstraintFilter } from '@/repositories/rag';
import { LocalEmbeddingService } from '@/services/knowledge/embeddings';
import { QueryPreprocessingService } from '@/services/chat/preprocessing';
import {
  Bm25Retriever,
  ExactEntityRetriever,
  keywordRetrievalQuery,
  PgVectorRetriever,
} from '@/services/chat/retrieval/retrievers.js';
import { ChatRetrievalService } from '@/services/chat/retrieval';

const sqlText = (query: Prisma.Sql): string => query.strings.join('?');
const isSql = (value: unknown): value is Prisma.Sql =>
  typeof value === 'object'
  && value !== null
  && 'strings' in value
  && Array.isArray(value.strings);
const rawQueryText = (call: unknown[]): string => {
  const [strings, ...values] = call;
  if (!Array.isArray(strings)) return '';

  return strings.reduce(
    (text, part, index) =>
      `${text}${String(part)}${
        isSql(values[index])
          ? sqlText(values[index])
          : '?'
      }`,
    '',
  );
};
const canonical = QueryPreprocessingService.process('Find filtered movies like Arrival');
const constraints: QueryConstraints = {
  year: { gte: 1990, lte: 1999 },
  genre: ['Science Fiction'],
  runtime: { lt: 120 },
  language: 'English',
  director: 'Christopher Nolan',
  actor: 'Leonardo DiCaprio',
  collection: 'Batman',
  rating: { gte: 8 },
};
const analysis: QueryAnalysisResult = {
  intent: Intent.RECOMMENDATION,
  task: 'MOVIE_RECOMMENDATION',
  emotion: 'neutral',
  sentiment: 'NEUTRAL',
  entities: [{
    type: 'MOVIE',
    value: 'Arrival',
    normalizedValue: 'Arrival',
    confidence: 1,
  }],
  constraints,
  retrievalStrategy: 'HYBRID',
  intentConfidence: 1,
  emotionConfidence: 1,
  deterministicConfidence: 1,
  overallConfidence: 1,
  confidence: 1,
};

afterEach(() => vi.restoreAllMocks());

describe('PostgreSQL movie constraint filter', () => {
  it.each([
    [{ year: 1999 }, 'm.release_year =', 1999],
    [{ genre: 'Drama' }, 'FROM movie_genres', ['drama']],
    [{ runtime: { lte: 100 } }, 'm.runtime_minutes <=', 100],
    [{ language: ['French', 'English'] }, 'lower(m.language)', ['french', 'english']],
    [{ director: 'Denis Villeneuve' }, "mp.role = 'DIRECTOR'", ['denis villeneuve']],
    [{ actor: 'Amy Adams' }, "mp.role = 'ACTOR'", ['amy adams']],
    [{ franchise: 'Alien' }, "lower(COALESCE(m.collection, '')) LIKE", ['%alien%']],
    [{ rating: { gt: 7.5 } }, "d.metadata->>'voteAverage'", 7.5],
  ] as const)(
    'builds a SQL predicate for %#',
    (filter, expectedSql, expectedValue) => {
      const query = buildMovieConstraintFilter(filter);

      expect(sqlText(query)).toContain(expectedSql);
      expect(query.values).toContainEqual(expectedValue);
    },
  );

  it('supports inclusive and exclusive release-year ranges', () => {
    const query = buildMovieConstraintFilter({
      year: { gt: 1980, gte: 1981, lt: 1990, lte: 1989 },
    });

    expect(sqlText(query)).toContain('m.release_year >');
    expect(sqlText(query)).toContain('m.release_year >=');
    expect(sqlText(query)).toContain('m.release_year <');
    expect(sqlText(query)).toContain('m.release_year <=');
    expect(query.values).toEqual([1980, 1981, 1990, 1989]);
  });

  it('pushes the same predicates into vector, BM25, and exact SQL', async () => {
    const raw = vi.spyOn(prisma, '$queryRaw').mockResolvedValue([]);
    const filter = { constraints };

    await VectorRepository.semanticSearch([0, 0], 8, filter);
    await VectorRepository.keywordSearch('space', 8, filter);
    await VectorRepository.exactEntitySearch(['Arrival'], 8, filter);

    expect(raw).toHaveBeenCalledTimes(3);
    for (const call of raw.mock.calls) {
      const text = rawQueryText(call);
      expect(text).toContain('m.release_year >=');
      expect(text).toContain('FROM movie_genres');
      expect(text).toContain('m.runtime_minutes <');
      expect(text).toContain('lower(m.language)');
      expect(text).toContain("mp.role = 'DIRECTOR'");
      expect(text).toContain("mp.role = 'ACTOR'");
      expect(text).toContain("lower(COALESCE(m.collection, '')) LIKE");
      expect(text).toContain("d.metadata->>'vote_average'");
    }
  });
});

describe('constraint-aware retrieval integration', () => {
  it('passes the identical extracted constraints to every hybrid retriever', async () => {
    vi.spyOn(LocalEmbeddingService, 'embed').mockResolvedValue([[0, 0]]);
    const vector = vi.spyOn(VectorRepository, 'semanticSearch').mockResolvedValue([]);
    const keyword = vi.spyOn(VectorRepository, 'keywordSearch').mockResolvedValue([]);
    const exact = vi.spyOn(VectorRepository, 'exactEntitySearch').mockResolvedValue([]);

    const result = await ChatRetrievalService.retrieve(canonical, analysis, {
      retrievers: [PgVectorRetriever, Bm25Retriever, ExactEntityRetriever],
    });

    const filter = {
      constraints,
      movieIds: [],
    };
    expect(vector).toHaveBeenCalledWith([0, 0], 24, filter);
    expect(keyword).toHaveBeenCalledWith(
      keywordRetrievalQuery(canonical, analysis),
      24,
      filter,
    );
    expect(exact).toHaveBeenCalledWith(['Arrival'], 24, filter);
    expect(result).toMatchObject({ chunks: [], totalChunks: 0, confidence: 0 });
  });
});
