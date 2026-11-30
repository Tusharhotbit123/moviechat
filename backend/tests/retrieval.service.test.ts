import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RetrievedChunk } from '@/interfaces/rag';
import type { CompactRetrievedChunk } from '@/interfaces/retrieval';
import { MovieMatchRepository } from '@/repositories/catalog';
import { VectorRepository } from '@/repositories/rag';
import { LocalEmbeddingService } from '@/services/knowledge/embeddings';
import {
  bm25,
  RetrievalService,
  rerank,
  terms,
} from '@/services/chat/retrieval/retrieval.service.js';

const chunk = (
  id: string,
  movieId: string,
  header: string,
  text: string,
  score = 0.5,
): CompactRetrievedChunk => ({
  id,
  movieId,
  score,
  source: 'https://en.wikipedia.org',
  text,
  metadata: { contextHeader: header },
});

describe('retrieval rerank', () => {
  it('drops reference words and stems plurals', () => {
    expect(terms('Who directed it?')).toEqual(['directed']);
    expect(terms('the other one')).toEqual([]);
    expect(terms('themes and sets')).toEqual(['theme', 'set']);
  });

  it('drops stop words from query terms', () => {
    expect(terms('Who composed the music for Inception?')).toEqual(
      expect.arrayContaining(['composed', 'music', 'inception']),
    );
    expect(terms('Who composed the music for Inception?')).not.toContain('the');
  });

  it('scores the header, so a chunk that never names its movie still matches the title', () => {
    const [plot, other] = bm25('How does Inception end?', [
      chunk(
        'a',
        'inception',
        'Inception (2010) — Plot',
        'Cobb spins the top and walks away.',
      ),
      chunk('b', 'salt', 'Salt (2010) — Box office', 'The film grossed $293 million.'),
    ]);

    expect(plot).toBeGreaterThan(other ?? 0);
  });

  it('boosts matched-movie chunks, then orders by BM25', () => {
    const ranked = rerank(
      'Who composed the music for Inception?',
      [
        chunk(
          'thing',
          'thing',
          'The Thing (1982) — Music',
          'Ennio Morricone composed the music.',
          0.9,
        ),
        chunk('lead', 'inception', 'Inception (2010) — Lead', 'A heist film.', 0.7),
        chunk(
          'music',
          'inception',
          'Inception (2010) — Music',
          'Hans Zimmer composed the music.',
          0.6,
        ),
      ],
      ['inception'],
    );

    expect(ranked.map(({ id }) => id)).toEqual(['music', 'lead', 'thing']);
  });

  it('caps each matched movie so a comparison gets both movies', () => {
    const many = (movie: string) =>
      Array.from({ length: 10 }, (_, index) =>
        chunk(
          `${movie}-${index}`,
          movie,
          `${movie} — Plot`,
          `${movie} ${movie} story`,
          0.9 - index / 100,
        ),
      );
    const ranked = rerank(
      'Compare alpha and beta',
      [...many('alpha'), ...many('beta')],
      ['alpha', 'beta'],
      8,
    );

    expect(ranked.filter(({ movieId }) => movieId === 'alpha')).toHaveLength(4);
    expect(ranked.filter(({ movieId }) => movieId === 'beta')).toHaveLength(4);
  });
});

describe('retrieval pinning', () => {
  afterEach(() => vi.restoreAllMocks());

  const row = (id: string, section: string, score: number): RetrievedChunk => ({
    id,
    documentId: 'doc',
    movieId: 'dangal',
    title: 'Dangal',
    content: `${section} text`,
    sourceUri: 'https://en.wikipedia.org/wiki/Dangal',
    score,
    metadata: {
      section,
      movieTitle: 'Dangal',
      contextHeader: `Dangal (2016) — ${section}`,
    },
  });
  const dangal = { movieId: 'dangal', title: 'Dangal', year: 2016, typo: false };

  it('puts the infobox and opening summary first, and a requested section in full', async () => {
    vi.spyOn(MovieMatchRepository, 'match').mockResolvedValue([dangal]);
    vi.spyOn(LocalEmbeddingService, 'embed').mockResolvedValue([[0.1]]);
    vi.spyOn(VectorRepository, 'semanticSearch').mockResolvedValue([
      row('release', 'Release', 0.6),
      row('reviews', 'Critical response', 0.55),
    ]);
    vi.spyOn(VectorRepository, 'exactEntitySearch').mockImplementation(
      async (_titles, _topK, filter) =>
        filter?.sections?.length
          ? [row('plot-1', 'Plot', 1), row('plot-2', 'Plot', 1)]
          : [
              row('infobox', 'Infobox', 1),
              row('lead-1', 'Lead', 1),
              row('lead-2', 'Lead', 1),
            ],
    );

    const plain = await RetrievalService.retrieve('How does Dangal end?');
    expect(plain.chunks.map(({ id }) => id).slice(0, 2)).toEqual(['infobox', 'lead-1']);

    const withPlot = await RetrievalService.retrieve(
      'How does Dangal end?',
      'how does dangal end',
      [dangal],
      'Plot',
    );
    expect(withPlot.chunks.map(({ id }) => id).slice(0, 4)).toEqual([
      'infobox',
      'lead-1',
      'plot-1',
      'plot-2',
    ]);
  });
});
