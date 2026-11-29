import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChunkGenerator } from '@/services/knowledge/wikipedia/chunk-generator.service.js';
import { CsvIngestionService } from '@/services/knowledge/wikipedia/csv-ingestion.service.js';
import { WikipediaContentExtractor } from '@/services/knowledge/wikipedia/wikipedia-content.extractor.js';
import { WikipediaService } from '@/services/knowledge/wikipedia';
import { WikipediaResolver } from '@/services/knowledge/wikipedia/wikipedia-resolver.service.js';
import { WikipediaPersistenceService } from '@/services/knowledge/wikipedia/persistence.service.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Wikipedia movie ingestion components', () => {
  it('accepts title/year manifests with optional IMDb IDs', () => {
    expect(
      WikipediaService.parseManifest(
        'title,year,imdb_id\nArrival,2016,tt2543164\nHeat,1995,',
      ),
    ).toEqual([
      { title: 'Arrival', year: 2016, imdbId: 'tt2543164', rowNumber: 2 },
      { title: 'Heat', year: 1995, rowNumber: 3 },
    ]);
    expect(() => WikipediaService.parseManifest('title,year\nArrival,nope')).toThrow(
      /row 2/i,
    );
  });

  it('extracts nested film infobox fields without crossing template boundaries', () => {
    const result = WikipediaContentExtractor.extractInfobox(`{{Infobox film
| name = Arrival
| director = [[Denis Villeneuve]]
| starring = {{Plainlist|* [[Amy Adams]]\n* [[Jeremy Renner]]}}
| runtime = 116 minutes
}}
Lead text.`);
    expect(result.name).toBe('Arrival');
    expect(result.director).toBe('Denis Villeneuve');
    expect(result.runtime).toBe('116 minutes');
  });

  it('preserves meaningful section boundaries and chunks sections independently', () => {
    const sections = WikipediaContentExtractor.extractSections(
      '<p>Lead facts.</p><h2>Plot</h2><p>Plot facts.</p><h2>Production</h2><p>Production facts.</p><h2>References</h2><p>Ignored.</p>',
    );
    expect(sections.map((section) => section.name)).toEqual([
      'Lead',
      'Plot',
      'Production',
    ]);
    const chunks = ChunkGenerator.generate(
      WikipediaService.mapMovie({
        input: { title: 'Example', year: 2001, rowNumber: 2 },
        page: {
          pageId: 10,
          revisionId: 20,
          title: 'Example (film)',
          sourceUrl: 'https://en.wikipedia.org/?curid=10',
          wikitext: '',
          html: '',
        },
        infobox: { director: 'A Director' },
        sections,
      }),
    );
    // The infobox fields become their own chunk, ahead of the article sections.
    expect(chunks.map((chunk) => chunk.metadata.section)).toEqual([
      'Infobox',
      'Lead',
      'Plot',
      'Production',
    ]);
    expect(chunks[1]?.metadata).toMatchObject({
      pageId: 10,
      revisionId: 20,
      chunkIndex: 1,
      movieTitle: 'Example',
    });
  });

  it('normalizes one canonical movie for both catalog rows and vector chunks', () => {
    const wikipediaMovie = WikipediaService.mapMovie({
      input: { title: 'Arrival', year: 2016, imdbId: 'tt2543164', rowNumber: 2 },
      page: {
        pageId: 42,
        revisionId: 7,
        title: 'Arrival (film)',
        sourceUrl: 'https://en.wikipedia.org/wiki/Arrival_(film)',
        wikitext: '',
        html: '',
      },
      infobox: {
        name: 'Arrival',
        director: 'Denis Villeneuve',
        starring: 'Amy Adams\nJeremy Renner',
        released: 'September 1, 2016 (2016-09-01)',
        runtime: '116 minutes',
        language: 'English',
        budget: '$47 million',
        gross: '$203.4 million',
      },
      sections: [
        {
          name: 'Lead',
          content: 'Arrival is an American science fiction drama film.',
          order: 0,
        },
        {
          name: 'Accolades',
          content: 'The film won Academy Awards recognition.',
          order: 1,
        },
      ],
    });

    expect(wikipediaMovie).toMatchObject({
      title: 'Arrival',
      releaseYear: 2016,
      runtimeMinutes: 116,
      language: 'English',
      budget: 47_000_000n,
      boxOffice: 203_400_000n,
      genres: ['Science fiction', 'Drama'],
    });
    expect(wikipediaMovie.people).toContainEqual({
      name: 'Denis Villeneuve',
      role: 'DIRECTOR',
    });
    expect(ChunkGenerator.generate(wikipediaMovie)[0]?.metadata).toMatchObject({
      pageId: 42,
      movieTitle: 'Arrival',
    });
  });

  it('cancels before starting another document and keeps completed work', async () => {
    vi.spyOn(CsvIngestionService, 'parse').mockReturnValue([
      { title: 'Arrival', year: 2016, rowNumber: 2 },
      { title: 'Alien', year: 1979, rowNumber: 3 },
    ]);
    const resolve = vi.spyOn(WikipediaResolver, 'resolve').mockResolvedValue({
      pageId: 42,
      revisionId: 7,
      title: 'Arrival (film)',
      sourceUrl: 'https://en.wikipedia.org/wiki/Arrival_(film)',
      wikitext: '',
      html: '',
    });
    vi.spyOn(WikipediaPersistenceService, 'isUnchanged').mockResolvedValue('document-1');
    const progress = vi.fn().mockResolvedValue(undefined);
    const checkpoint = vi
      .fn<() => Promise<'continue' | 'cancel'>>()
      .mockResolvedValueOnce('continue')
      .mockResolvedValueOnce('cancel');

    const result = await WikipediaService.ingest(
      { csv: 'ignored' },
      progress,
      undefined,
      undefined,
      checkpoint,
    );

    expect(result).toEqual({
      documentIds: ['document-1'],
      cancelled: true,
      interrupted: false,
    });
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(progress).toHaveBeenCalledWith(1, 2);
  });

  it('honors cancellation before the first document', async () => {
    vi.spyOn(CsvIngestionService, 'parse').mockReturnValue([
      { title: 'Arrival', year: 2016, rowNumber: 2 },
    ]);
    const resolve = vi.spyOn(WikipediaResolver, 'resolve');

    await expect(
      WikipediaService.ingest(
        { csv: 'ignored' },
        undefined,
        undefined,
        undefined,
        async () => 'cancel',
      ),
    ).resolves.toEqual({
      documentIds: [],
      cancelled: true,
      interrupted: false,
    });
    expect(resolve).not.toHaveBeenCalled();
  });

  it('returns work to the queue when shutdown reaches a document boundary', async () => {
    vi.spyOn(CsvIngestionService, 'parse').mockReturnValue([
      { title: 'Arrival', year: 2016, rowNumber: 2 },
    ]);

    await expect(
      WikipediaService.ingest(
        { csv: 'ignored' },
        undefined,
        undefined,
        undefined,
        async () => 'shutdown',
      ),
    ).resolves.toEqual({
      documentIds: [],
      cancelled: false,
      interrupted: true,
    });
  });
});

describe('parseMoney', () => {
  it('reads the US-dollar figure, keeps range units and ignores other currencies', async () => {
    const { parseMoney } =
      await import('@/services/knowledge/wikipedia/wikipedia-movie.mapper.js');

    expect(parseMoney('$839 million')).toBe(839_000_000n);
    expect(parseMoney('US$2.923 billion')).toBe(2_923_000_000n);
    expect(parseMoney('₩377.3 billion\n($258.1 million)')).toBe(258_100_000n);
    expect(parseMoney('$356–400 million')).toBe(356_000_000n);
    expect(parseMoney('₹55 crore')).toBeNull();
    expect(parseMoney('$1,500,000')).toBe(1_500_000n);
  });
});

describe('parseGenres', () => {
  it("puts Wikipedia's defining-sentence genres first, as written", async () => {
    const { parseGenres } =
      await import('@/services/knowledge/wikipedia/wikipedia-movie.mapper.js');

    expect(
      parseGenres(
        {},
        '2010 film by Christopher Nolan This article is about the 2010 film. Inception is a 2010 science fiction action film written and directed by Christopher Nolan.',
      ),
    ).toEqual(['Science fiction', 'Action']);
    expect(
      parseGenres(
        {},
        'The Godfather is a 1972 American epic gangster film directed by Francis Ford Coppola.',
      ),
    ).toEqual(['Epic', 'Gangster']);
    expect(
      parseGenres(
        {},
        '1995 crime drama film by Michael Mann Heat is a 1995 American epic crime film written by Mann.',
      ),
    ).toEqual(['Epic', 'Crime', 'Drama']);
    expect(
      parseGenres(
        {},
        'Sholay is a 1975 Indian Hindi -language action-adventure film directed by Ramesh Sippy.',
      ),
    ).toEqual(['Action', 'Adventure']);
    expect(
      parseGenres(
        {},
        'La La Land is a 2016 American romantic musical comedy-drama film written by Damien Chazelle.',
      ),
    ).toEqual(['Romantic', 'Musical', 'Comedy-drama', 'Comedy', 'Drama']);
    expect(
      parseGenres(
        {},
        'Knocked Up is a 2007 American romantic comedy film written by Judd Apatow.',
      ),
    ).toEqual(['Romantic comedy', 'Comedy']);
  });

  it('adds genre keywords from the rest of the lead after the defining ones', async () => {
    const { parseGenres } =
      await import('@/services/knowledge/wikipedia/wikipedia-movie.mapper.js');

    expect(
      parseGenres(
        {},
        'Up is a 2009 American animated adventure film. Its musical score won awards.',
      ),
    ).toEqual(['Animated', 'Adventure', 'Musical']);
    expect(parseGenres({}, 'A list of credits with no defining sentence.')).toEqual([]);
    expect(parseGenres({ genre: 'Drama, Thriller' }, 'X is a 2000 comedy film.')).toEqual(
      ['Drama', 'Thriller'],
    );
  });
});
