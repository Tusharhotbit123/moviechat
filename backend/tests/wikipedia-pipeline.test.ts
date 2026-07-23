import { describe, expect, it } from 'vitest';
import { ChunkGenerator } from '@/services/wikipedia/chunk-generator.service.js';
import { CsvIngestionService } from '@/services/wikipedia/csv-ingestion.service.js';
import { InfoboxExtractor } from '@/services/wikipedia/infobox-extractor.service.js';
import { SectionExtractor } from '@/services/wikipedia/section-extractor.service.js';
import { CanonicalMovieParser } from '@/services/wikipedia/canonical-movie-parser.service.js';

describe('Wikipedia movie ingestion components', () => {
  it('accepts title/year manifests with optional IMDb IDs', () => {
    expect(CsvIngestionService.parse('title,year,imdb_id\nArrival,2016,tt2543164\nHeat,1995,')).toEqual([
      { title: 'Arrival', year: 2016, imdbId: 'tt2543164', rowNumber: 2 },
      { title: 'Heat', year: 1995, rowNumber: 3 },
    ]);
    expect(() => CsvIngestionService.parse('title,year\nArrival,nope')).toThrow(/row 2/i);
  });

  it('extracts nested film infobox fields without crossing template boundaries', () => {
    const result = InfoboxExtractor.extract(`{{Infobox film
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
    const sections = SectionExtractor.extract('<p>Lead facts.</p><h2>Plot</h2><p>Plot facts.</p><h2>Production</h2><p>Production facts.</p><h2>References</h2><p>Ignored.</p>');
    expect(sections.map((section) => section.name)).toEqual(['Lead', 'Plot', 'Production']);
    const chunks = ChunkGenerator.generate({
      input: { title: 'Example', year: 2001, rowNumber: 2 },
      page: { pageId: 10, revisionId: 20, title: 'Example (film)', sourceUrl: 'https://en.wikipedia.org/?curid=10', wikitext: '', html: '', sections: [] },
      infobox: { director: 'A Director' },
      sections,
    });
    expect(chunks.map((chunk) => chunk.metadata.section)).toEqual(['Lead', 'Plot', 'Production']);
    expect(chunks[1]?.metadata).toMatchObject({ pageId: 10, revisionId: 20, chunkIndex: 1, movieTitle: 'Example' });
  });

  it('normalizes one canonical movie for both catalog rows and vector chunks', () => {
    const canonical = CanonicalMovieParser.parse({
      input: { title: 'Arrival', year: 2016, imdbId: 'tt2543164', rowNumber: 2 },
      page: { pageId: 42, revisionId: 7, title: 'Arrival (film)', sourceUrl: 'https://en.wikipedia.org/wiki/Arrival_(film)', wikitext: '', html: '', sections: [] },
      infobox: { name: 'Arrival', director: 'Denis Villeneuve', starring: 'Amy Adams\nJeremy Renner', released: 'September 1, 2016 (2016-09-01)', runtime: '116 minutes', language: 'English', budget: '$47 million', gross: '$203.4 million' },
      sections: [
        { name: 'Lead', content: 'Arrival is an American science fiction drama film.', order: 0 },
        { name: 'Accolades', content: 'The film won Academy Awards recognition.', order: 1 },
      ],
    });

    expect(canonical).toMatchObject({ title: 'Arrival', releaseYear: 2016, runtimeMinutes: 116, language: 'English', budget: 47_000_000n, boxOffice: 203_400_000n, genres: ['Drama', 'Science fiction'] });
    expect(canonical.people).toContainEqual({ name: 'Denis Villeneuve', role: 'DIRECTOR' });
    expect(ChunkGenerator.generate(canonical)[0]?.metadata).toMatchObject({ pageId: 42, movieTitle: 'Arrival' });
  });
});
