import { describe, expect, it } from 'vitest';
import {
  CsvDocumentSource,
  MarkdownDocumentSource,
  TmdbDocumentSource,
} from '@/services/embeddings';

describe('MarkdownDocumentSource', () => {
  it('normalizes inline markdown into the common document contract', async () => {
    const [doc] = await MarkdownDocumentSource.extract({
      title: 'Alien',
      content: '# Alien',
      sourceUri: 'movie.md',
    });
    expect(doc).toMatchObject({
      sourceType: 'markdown',
      title: 'Alien',
      sourceUri: 'movie.md',
    });
  });
});

describe('CsvDocumentSource', () => {
  it('maps common movie CSV columns and preserves extra fields as metadata', async () => {
    const docs = await CsvDocumentSource.extract({
      csv: 'title,overview,tmdb_id,year\nAlien,"A crew meets a creature",348,1979',
      fileName: 'movies.csv',
    });
    expect(docs[0]).toMatchObject({
      title: 'Alien',
      content: 'A crew meets a creature',
      externalId: '348',
      sourceUri: 'csv:movies.csv:348',
      metadata: { tmdb_id: '348', year: '1979' },
    });
  });

  it('derives content for sparse rows and skips rows without a title', async () => {
    const docs = await CsvDocumentSource.extract({
      csv: 'title,overview,year\nAlien,,1979\n,Missing title,2000',
      fileName: 'sparse.csv',
    });

    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ title: 'Alien', content: 'year: 1979' });
  });
});

describe('TmdbDocumentSource', () => {
  it('builds a rich searchable document from live API details', async () => {
    const docs = await TmdbDocumentSource.extract({
      id: 348,
      title: 'Alien',
      overview: 'A crew encounters a hostile creature.',
      release_date: '1979-05-25',
      genres: [{ name: 'Science Fiction' }, { name: 'Horror' }],
      credits: { cast: [{ name: 'Sigourney Weaver' }] },
      keywords: { keywords: [{ name: 'spaceship' }] },
      vote_average: 8.2,
    });

    expect(docs[0]).toMatchObject({
      sourceType: 'tmdb',
      sourceUri: 'tmdb:movie:348',
      externalId: '348',
      title: 'Alien',
      metadata: { tmdbId: 348, mediaType: 'movie' },
    });
    expect(docs[0]?.content).toContain('Sigourney Weaver');
    expect(docs[0]?.content).toContain('spaceship');
  });
});
