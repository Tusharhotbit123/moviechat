import {
  decodeUtf8Csv,
  isAcceptedCsvFile,
  ManifestValidationError,
  MAX_CSV_BYTES,
  parseMovieManifest,
} from '@moviechat/csv-manifest';

const withoutRowNumber = (
  row: ReturnType<typeof parseMovieManifest>[number],
) => ({
  title: row.title,
  year: row.year,
  ...(row.imdbId ? { imdbId: row.imdbId } : {}),
});

describe('shared movie manifest parser', () => {
  it('parses the supplied Narnia row with a quoted comma', () => {
    const [row] = parseMovieManifest(
      'title,year\n"The Chronicles of Narnia: The Lion, the Witch and the Wardrobe",2005',
    );

    expect(withoutRowNumber(row!)).toEqual({
      title: 'The Chronicles of Narnia: The Lion, the Witch and the Wardrobe',
      year: 2005,
    });
    expect(row?.rowNumber).toBe(2);
  });

  it.each([
    {
      name: 'LF records',
      csv: 'title,year\nArrival,2016\nHeat,1995',
      titles: ['Arrival', 'Heat'],
    },
    {
      name: 'CRLF records',
      csv: 'title,year\r\nArrival,2016\r\nHeat,1995',
      titles: ['Arrival', 'Heat'],
    },
    {
      name: 'UTF-8 BOM',
      csv: '\uFEFFtitle,year\nArrival,2016',
      titles: ['Arrival'],
    },
    {
      name: 'escaped quotes',
      csv: 'title,year\n"The ""Quoted"" Film",2005',
      titles: ['The "Quoted" Film'],
    },
    {
      name: 'multiline quoted fields',
      csv: 'title,year\n"A title\ncontinued",2005',
      titles: ['A title\ncontinued'],
    },
  ])('supports $name', ({ csv, titles }) => {
    expect(parseMovieManifest(csv).map(({ title }) => title)).toEqual(titles);
  });

  it('keeps IMDb ID optional and accepts an empty optional value', () => {
    expect(parseMovieManifest('title,year\nArrival,2016')).toEqual([
      { title: 'Arrival', year: 2016, rowNumber: 2 },
    ]);
    expect(parseMovieManifest('title,year,imdb_id\nArrival,2016,')).toEqual([
      { title: 'Arrival', year: 2016, rowNumber: 2 },
    ]);
    expect(parseMovieManifest('title,year,imdb_id\nArrival,2016,tt2543164')).toEqual([
      { title: 'Arrival', year: 2016, imdbId: 'tt2543164', rowNumber: 2 },
    ]);
  });

  it('rejects duplicate and normalized-colliding headers', () => {
    expect(() =>
      parseMovieManifest('title,title,year\nFirst,Second,2005'),
    ).toThrow(ManifestValidationError);
    try {
      parseMovieManifest('title,year,imdb_id,imdb-id\nArrival,2016,,');
    } catch (error) {
      expect(error).toBeInstanceOf(ManifestValidationError);
      expect((error as ManifestValidationError).diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            row: 1,
            field: 'headers',
            code: 'DUPLICATE_HEADER',
          }),
        ]),
      );
    }
  });

  it('reports malformed CSV with parser diagnostics', () => {
    try {
      parseMovieManifest('title,year\n"Unclosed title,2005');
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ManifestValidationError);
      expect((error as ManifestValidationError).diagnostics[0]).toEqual(
        expect.objectContaining({
          field: 'csv',
          expected: 'well-formed RFC 4180 CSV',
        }),
      );
    }
  });

  it.each([
    {
      csv: 'title,year\nArrival,nope',
      field: 'year',
      code: 'INVALID_YEAR',
    },
    {
      csv: 'title,year\n,2016',
      field: 'title',
      code: 'EMPTY_TITLE',
    },
    {
      csv: 'title,year,imdb_id\nArrival,2016,123',
      field: 'imdb_id',
      code: 'INVALID_IMDB_ID',
    },
  ])('returns field-level diagnostics for $code', ({ csv, field, code }) => {
    try {
      parseMovieManifest(csv);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ManifestValidationError);
      const diagnostics = (error as ManifestValidationError).diagnostics;
      expect(diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            row: 2,
            field,
            code,
          }),
        ]),
      );
      expect(diagnostics[0]).toHaveProperty('received');
      expect(typeof diagnostics[0]?.expected).toBe('string');
    }
  });

  it('rejects duplicate movie rows deterministically', () => {
    expect(() =>
      parseMovieManifest('title,year\nArrival,2016\nArrival,2016'),
    ).toThrow(/duplicate movie/i);
  });

  it('uses one consistent file policy and exposes the 10 MB limit', () => {
    expect(MAX_CSV_BYTES).toBe(10 * 1024 * 1024);
    expect(isAcceptedCsvFile({ name: 'movies.csv', type: 'text/csv' })).toBe(true);
    expect(isAcceptedCsvFile({
      name: 'movies.csv',
      type: 'application/vnd.ms-excel',
    })).toBe(true);
    expect(isAcceptedCsvFile({ name: 'movies.txt', type: 'text/csv' })).toBe(false);
    expect(isAcceptedCsvFile({ name: 'movies.csv', type: 'image/png' })).toBe(false);
  });

  it('decodes UTF-8 strictly and rejects invalid byte sequences', () => {
    expect(decodeUtf8Csv(new TextEncoder().encode('title,year\nArrival,2016')))
      .toBe('title,year\nArrival,2016');
    expect(() => decodeUtf8Csv(Uint8Array.from([0xc3, 0x28])))
      .toThrow(/INVALID_UTF8/);
  });
});
