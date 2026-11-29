import { afterEach, describe, expect, it, vi } from 'vitest';
import { CatalogQueryRepository, MovieFactsRepository } from '@/repositories/catalog';
import { ConversationService } from '@/services/chat/conversation/conversation.service.js';
import { LLMGenerationEngine, NOT_FOUND } from '@/services/chat/generation';
import {
  dbOperationSchema,
  extractDbOperation,
  renderDbResult,
} from '@/services/chat/postprocessing/db-operation.js';
import { RetrievalService } from '@/services/chat/retrieval/retrieval.service.js';

const row = (
  title: string,
  year: number,
  runtimeMinutes: number,
  boxOffice: number | null = null,
) => ({
  movieId: title,
  title,
  year,
  runtimeMinutes,
  boxOffice,
  wikipediaUrl: `https://en.wikipedia.org/wiki/${title}`,
});

afterEach(() => vi.restoreAllMocks());

describe('DB operation schema', () => {
  it('accepts whitelisted operations', () => {
    expect(
      dbOperationSchema.safeParse({ op: 'filter', where: { runtime: { lt: 90 } } })
        .success,
    ).toBe(true);
    expect(
      dbOperationSchema.safeParse({
        op: 'top',
        sort: { field: 'box_office', direction: 'desc' },
        limit: 3,
      }).success,
    ).toBe(true);
    expect(
      dbOperationSchema.safeParse({ op: 'count', where: { genre: 'Drama' } }).success,
    ).toBe(true);
    expect(
      dbOperationSchema.safeParse({ op: 'related', movie: 'Inception' }).success,
    ).toBe(true);
  });

  it('rejects unknown fields, unbounded lists and incomplete operations', () => {
    expect(
      dbOperationSchema.safeParse({ op: 'filter', where: { rating: 9 } }).success,
    ).toBe(false);
    expect(dbOperationSchema.safeParse({ op: 'filter' }).success).toBe(false);
    expect(dbOperationSchema.safeParse({ op: 'top' }).success).toBe(false);
    expect(dbOperationSchema.safeParse({ op: 'related' }).success).toBe(false);
    expect(dbOperationSchema.safeParse({ op: 'drop table', where: {} }).success).toBe(
      false,
    );
    expect(
      dbOperationSchema.safeParse({ op: 'filter', where: { genre: 'Drama' }, limit: 500 })
        .success,
    ).toBe(false);
  });
});

describe('extractDbOperation', () => {
  it('splits the lead-in from the operation', () => {
    const result = extractDbOperation(
      'Here they are: <db>{"op":"filter","where":{"runtime":{"lt":90}}}</db>',
    );

    expect(result.text).toBe('Here they are:');
    expect(result.operation?.where).toEqual({ runtime: { lt: 90 } });
    expect(result.invalid).toBe(false);
  });

  it('flags a malformed or non-whitelisted block', () => {
    expect(extractDbOperation('x <db>{not json}</db>').invalid).toBe(true);
    expect(
      extractDbOperation('x <db>{"op":"filter","where":{"rating":1}}</db>').invalid,
    ).toBe(true);
    expect(extractDbOperation('No lookup here [1].')).toEqual({
      text: 'No lookup here [1].',
      operation: null,
      invalid: false,
    });
  });
});

describe('renderDbResult', () => {
  it('renders rows with the filtered or sorted field, and counts', () => {
    const filter = dbOperationSchema.parse({
      op: 'filter',
      where: { runtime: { lt: 90 } },
    });
    expect(renderDbResult(filter, { rows: [row('Totoro', 1988, 86)], count: null })).toBe(
      '- Totoro (1988), 86 min',
    );

    const top = dbOperationSchema.parse({
      op: 'top',
      sort: { field: 'box_office', direction: 'desc' },
    });
    expect(
      renderDbResult(top, {
        rows: [row('Avatar', 2009, 162, 2_923_000_000)],
        count: null,
      }),
    ).toBe('- Avatar (2009), $2.92 billion');

    const count = dbOperationSchema.parse({ op: 'count', where: { genre: 'Drama' } });
    expect(renderDbResult(count, { rows: [], count: 42 })).toBe('42 movies.');
    expect(renderDbResult(filter, { rows: [], count: null })).toMatch(
      /couldn't find any movies/u,
    );
  });
});

describe('pipeline with a DB operation', () => {
  const noEvidence = () =>
    vi.spyOn(RetrievalService, 'retrieve').mockResolvedValue({
      chunks: [],
      matched: [],
      topSimilarity: 0.4,
      relevant: true,
      candidates: 0,
    });
  const reply = (response: string) =>
    vi.spyOn(LLMGenerationEngine, 'generate').mockResolvedValue({
      response,
      model: 'test',
      provider: 'test',
      inputTokens: 1,
      outputTokens: 1,
      generationTimeMs: 1,
      finishReason: 'stop',
    });

  it('runs the lookup and renders catalog rows after the lead-in', async () => {
    noEvidence();
    reply(
      'Here are movies under that length: <db>{"op":"filter","where":{"runtime":{"lt":90}}}</db>',
    );
    const run = vi.spyOn(CatalogQueryRepository, 'run').mockResolvedValue({
      rows: [row('My Neighbor Totoro', 1988, 86)],
      count: null,
    });

    const result = await ConversationService.runTurn({
      query: 'Movies under 90 minutes',
      history: [],
    });

    expect(run).toHaveBeenCalledWith(expect.objectContaining({ op: 'filter' }), []);
    expect(result.status).toBe('SUCCESS');
    expect(result.answer).toBe(
      'Here are movies under that length:\n- My Neighbor Totoro (1988), 86 min',
    );
    expect(result.sources.map(({ title }) => title)).toEqual(['My Neighbor Totoro']);
  });

  it('ignores an invalid lookup and keeps the model text', async () => {
    noEvidence();
    reply('Hello! Ask me about movies. <db>{"op":"filter","where":{"rating":9}}</db>');
    const run = vi.spyOn(CatalogQueryRepository, 'run');

    const result = await ConversationService.runTurn({ query: 'hi', history: [] });

    expect(run).not.toHaveBeenCalled();
    expect(result.answer).toBe('Hello! Ask me about movies.');
  });

  it('answers not-found when an invalid lookup leaves no grounded text', async () => {
    noEvidence();
    reply('<db>{"op":"filter","where":{"rating":9}}</db>');

    const result = await ConversationService.runTurn({
      query: 'Best rated movies',
      history: [],
    });

    expect(result.answer).toBe(NOT_FOUND);
  });

  it('ranks only the compared movies when two are matched', async () => {
    vi.spyOn(MovieFactsRepository, 'facts').mockResolvedValue([]);
    vi.spyOn(MovieFactsRepository, 'related').mockResolvedValue([]);
    vi.spyOn(RetrievalService, 'retrieve').mockResolvedValue({
      chunks: [],
      matched: [
        { movieId: 'a', title: '12 Angry Men', year: 1957, typo: false },
        { movieId: 'b', title: 'Contact', year: 1997, typo: false },
      ],
      topSimilarity: 0.6,
      relevant: true,
      candidates: 0,
    });
    reply(
      'The longer one: <db>{"op":"top","sort":{"field":"runtime","direction":"desc"},"limit":1}</db>',
    );
    const run = vi.spyOn(CatalogQueryRepository, 'run').mockResolvedValue({
      rows: [row('Contact', 1997, 150)],
      count: null,
    });

    const result = await ConversationService.runTurn({
      query: 'Which is longer, 12 Angry Men or Contact?',
      history: [],
    });

    expect(run).toHaveBeenCalledWith(expect.objectContaining({ op: 'top' }), ['a', 'b']);
    expect(result.answer).toBe('The longer one:\n- Contact (1997), 150 min');
  });
});

describe('normalizeGenre', () => {
  it('maps what people type onto Wikipedia genre labels', async () => {
    const { normalizeGenre } =
      await import('@/repositories/catalog/catalog-query.repository.js');

    expect(normalizeGenre('Sci-Fi')).toBe('science fiction');
    expect(normalizeGenre('biopics')).toBe('biographical');
    expect(normalizeGenre('rom-com')).toBe('romantic comedy');
    expect(normalizeGenre('comedies')).toBe('comedy');
    expect(normalizeGenre('thrillers')).toBe('thriller');
    expect(normalizeGenre('epic')).toBe('epic');
    expect(normalizeGenre('Animation')).toBe('animated');
  });
});
