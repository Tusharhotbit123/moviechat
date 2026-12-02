import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import type { MovieChunk } from '@/repositories/movieChunks/movieChunk.repository.js';
import type { MovieMatch } from '@/repositories/movieMetadata';
import { MovieChunkRepository } from '@/repositories/movieChunks';
import { MovieMetadataRepository } from '@/repositories/movieMetadata';
import { LocalEmbeddingService } from '@/services/ingestion/localEmbedding.service.js';
import { type RetrievalQuery, type RetrievedChunk, RetrievalService } from './retrieval.service.js';

type Row = Partial<MovieChunk> & { id: string };

const inception: MovieMatch = { movieId: 'm-inception', title: 'Inception', year: 2010, typo: false };
const interstellar: MovieMatch = { movieId: 'm-interstellar', title: 'Interstellar', year: 2014, typo: false };

const row = (fields: Row): MovieChunk => {

  const chunk: MovieChunk = {
    documentId: `doc-${fields.id}`,
    movieId: inception.movieId,
    title: 'Inception',
    content: 'text',
    sourceUri: 'https://en.wikipedia.org/wiki/Inception',
    score: 0.5,
    metadata: { section: 'Plot' },
    ...fields,
  };

  return chunk;

};

const chunk = (fields: Partial<RetrievedChunk> & { id: string }): RetrievedChunk => {

  const retrieved: RetrievedChunk = { movieId: inception.movieId, score: 0.5, source: 'wiki', text: 'text', ...fields };

  return retrieved;

};

const query = (fields: Partial<RetrievalQuery>): RetrievalQuery => {

  const full: RetrievalQuery = {
    question: 'Who directed Inception?',
    searchText: 'who directed inception',
    requested: [],
    section: null,
    previousQuestions: [],
    ...fields,
  };

  return full;

};

describe('RetrievalService.keywords', () => {

  it('folds accents, drops stop and reference words, and makes plurals singular', () => {

    const words = RetrievalService['keywords']('Who composed the Amélie soundtracks for it?');

    assert.deepEqual(words, ['composed', 'amelie', 'soundtrack']);

  });

  it('keeps words ending in a double s', () => {

    const words = RetrievalService['keywords']('the boss and the glass');

    assert.deepEqual(words, ['boss', 'glass']);

  });

});

describe('RetrievalService.spreadAcrossMovies', () => {

  it('caps each focus movie at its share of the top 8', () => {

    const first = Array.from({ length: 10 }, (_, index) => chunk({ id: `a${index}`, movieId: 'a' }));
    const second = Array.from({ length: 10 }, (_, index) => chunk({ id: `b${index}`, movieId: 'b' }));
    const top = RetrievalService['spreadAcrossMovies']([...first, ...second], new Set(['a', 'b']));

    assert.equal(top.length, 8);
    assert.equal(top.filter(({ movieId }) => movieId === 'a').length, 4);
    assert.equal(top.filter(({ movieId }) => movieId === 'b').length, 4);

  });

  it('does not cap movies that are not focus movies', () => {

    const others = Array.from({ length: 10 }, (_, index) => chunk({ id: `c${index}`, movieId: 'c' }));
    const top = RetrievalService['spreadAcrossMovies'](others, new Set(['a', 'b']));

    assert.equal(top.length, 8);

  });

});

describe('RetrievalService.rank', () => {

  it('drops weak chunks without a keyword hit and keeps weak chunks with one', () => {

    const strong = chunk({ id: 'strong', score: 0.6, text: 'cast list' });
    const weakHit = chunk({ id: 'weak-hit', score: 0.1, text: 'the score was composed by hans zimmer' });
    const weakMiss = chunk({ id: 'weak-miss', score: 0.1, text: 'box office totals' });
    const ranked = RetrievalService['rank']('composed', [strong, weakHit, weakMiss], new Set());

    assert.deepEqual(ranked.map(({ id }) => id).sort(), ['strong', 'weak-hit']);

  });

  it('puts focus-movie chunks ahead of better scored chunks from other movies', () => {

    const other = chunk({ id: 'other', movieId: 'm-other', score: 0.9 });
    const focus = chunk({ id: 'focus', score: 0.4 });
    const ranked = RetrievalService['rank']('', [other, focus], new Set([inception.movieId]));

    assert.deepEqual(ranked.map(({ id }) => id), ['focus', 'other']);

  });

  it('orders by fused keyword and meaning rank within the same group', () => {

    const meaningOnly = chunk({ id: 'meaning-only', score: 0.7, text: 'unrelated words' });
    const both = chunk({ id: 'both', score: 0.65, text: 'the music was composed in london' });
    const ranked = RetrievalService['rank']('composed music', [meaningOnly, both], new Set());

    assert.deepEqual(ranked.map(({ id }) => id), ['both', 'meaning-only']);

  });

});

describe('RetrievalService.retrieve', () => {

  let titleMatches: Record<string, MovieMatch[]>;

  beforeEach(() => {

    titleMatches = {};
    mock.method(MovieMetadataRepository, 'lookup', async ({ text }: { text: string }) => titleMatches[text] ?? []);
    mock.method(LocalEmbeddingService, 'embed', async () => [[0.1, 0.2]]);
    mock.method(MovieChunkRepository, 'searchByEmbedding', async () => []);
    mock.method(MovieChunkRepository, 'searchByKeywords', async () => []);
    mock.method(MovieChunkRepository, 'listByMovie', async () => []);

  });

  afterEach(() => {

    mock.restoreAll();

  });

  it('returns no chunks, but keeps the matched movies, when the embedding fails', async () => {

    titleMatches['Who directed Inception?'] = [inception];
    mock.method(LocalEmbeddingService, 'embed', async () => []);
    const result = await RetrievalService.retrieve(query({}));

    assert.deepEqual(result.chunks, []);
    assert.deepEqual(result.matched, [inception]);
    assert.equal(result.relevant, true);

  });

  it('pins the first two intro chunks of a focus movie ahead of the ranked chunks', async () => {

    titleMatches['Who directed Inception?'] = [inception];
    const intros = [
      row({ id: 'infobox', score: 0, metadata: { section: 'Infobox' } }),
      row({ id: 'lead', score: 0, metadata: { section: 'Lead' } }),
      row({ id: 'lead-2', score: 0, metadata: { section: 'Lead' } }),
    ];
    mock.method(MovieChunkRepository, 'listByMovie', async () => intros);
    mock.method(MovieChunkRepository, 'searchByEmbedding', async () => [row({ id: 'plot', score: 0.7 })]);
    const result = await RetrievalService.retrieve(query({}));

    assert.deepEqual(result.chunks.slice(0, 2).map(({ id }) => id), ['infobox', 'lead']);
    assert.ok(result.chunks.some(({ id }) => id === 'plot'));

  });

  it('adds keyword-search chunks to the candidates, scored by similarity', async () => {

    mock.method(MovieChunkRepository, 'searchByKeywords', async () => [
      row({ id: 'totem', score: 0.3, content: 'a spinning top totem' }),
    ]);
    const result = await RetrievalService.retrieve(query({ question: 'spinning top totem', searchText: 'spinning top totem' }));

    assert.deepEqual(result.chunks.map(({ id }) => id), ['totem']);

  });

  it('skips the keyword search when the question has no keyword words', async () => {

    const keywordSearch = mock.method(MovieChunkRepository, 'searchByKeywords', async () => []);
    await RetrievalService.retrieve(query({ question: 'who is it?', searchText: 'who is it' }));

    assert.equal(keywordSearch.mock.callCount(), 0);

  });

  it('uses the previous question\'s movies for a follow-up that names no movie', async () => {

    titleMatches['Tell me about Interstellar.'] = [interstellar];
    const result = await RetrievalService.retrieve(query({
      question: 'Who directed it?',
      searchText: 'who directed it',
      previousQuestions: ['Tell me about Interstellar.'],
    }));

    assert.deepEqual(result.matched, [interstellar]);

  });

  it('adds the carried-over movie titles to the text it embeds for a follow-up', async () => {

    titleMatches['Tell me about Interstellar.'] = [interstellar];
    const embed = mock.method(LocalEmbeddingService, 'embed', async () => [[0.1, 0.2]]);
    await RetrievalService.retrieve(query({
      question: 'Who directed it?',
      searchText: 'who directed it',
      previousQuestions: ['Tell me about Interstellar.'],
    }));

    assert.deepEqual(embed.mock.calls[0]?.arguments[0], ['Interstellar who directed it']);

  });

  it('embeds the search text unchanged when no movie is carried over', async () => {

    titleMatches['Who directed Inception?'] = [inception];
    const embed = mock.method(LocalEmbeddingService, 'embed', async () => [[0.1, 0.2]]);
    await RetrievalService.retrieve(query({ previousQuestions: ['Tell me about Interstellar.'] }));

    assert.deepEqual(embed.mock.calls[0]?.arguments[0], ['who directed inception']);

  });

  it('walks back past a message without a movie to the last one that names one', async () => {

    titleMatches['Tell me about Inception.'] = [inception];
    const result = await RetrievalService.retrieve(query({
      question: 'Who composed the music for it?',
      searchText: 'who composed the music for it',
      previousQuestions: ['Thanks!', 'Tell me about Inception.'],
    }));

    assert.deepEqual(result.matched, [inception]);

  });

  it('does not carry the previous movie over when the question has no reference word', async () => {

    titleMatches['Tell me about Interstellar.'] = [interstellar];
    const result = await RetrievalService.retrieve(query({
      question: 'Recommend a space movie',
      searchText: 'recommend a space movie',
      previousQuestions: ['Tell me about Interstellar.'],
    }));

    assert.deepEqual(result.matched, []);

  });

  it('prefers a movie named in the question over the previous question\'s movie', async () => {

    titleMatches['Who directed Inception then?'] = [inception];
    titleMatches['Tell me about Interstellar.'] = [interstellar];
    const result = await RetrievalService.retrieve(query({
      question: 'Who directed Inception then?',
      previousQuestions: ['Tell me about Interstellar.'],
    }));

    assert.deepEqual(result.matched, [inception]);

  });

  it('fetches a requested section under both its given and capitalized names', async () => {

    const listByMovie = mock.method(MovieChunkRepository, 'listByMovie', async () => []);
    await RetrievalService.retrieve(query({ requested: [inception], section: 'plot' }));
    const sectionCall = listByMovie.mock.calls.find(({ arguments: args }) => args[2] !== undefined);

    assert.deepEqual(sectionCall?.arguments[2], ['plot', 'Plot']);

  });

  it('counts chunks dropped by the floor', async () => {

    titleMatches['Who directed Inception?'] = [inception];
    mock.method(MovieChunkRepository, 'searchByEmbedding', async () => [
      row({ id: 'strong', score: 0.6 }),
      row({ id: 'weak', score: 0.1, content: 'box office totals' }),
    ]);
    const result = await RetrievalService.retrieve(query({}));

    assert.equal(result.droppedByFloor, 1);
    assert.ok(!result.chunks.some(({ id }) => id === 'weak'));

  });

});
