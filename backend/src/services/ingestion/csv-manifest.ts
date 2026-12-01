import { parse } from 'csv-parse/sync';
import { BadRequestException, type ManifestDiagnostic, ManifestValidationError } from '@/config/errors';
import type { CsvMapping, MovieCsvRow } from './types.js';

/** The movie CSV an ingestion starts from: a header with title and year (optionally an IMDb ID), one movie per row. */
export class CsvManifest {

  /** Decodes and validates the CSV; a bad file becomes a 400 listing every problem by row. */
  static parse(input: Uint8Array, mapping: CsvMapping = {}): MovieCsvRow[] {

    try {

      return CsvManifest.rows(CsvManifest.records(input), mapping);

    } catch (error) {

      if (error instanceof ManifestValidationError)
        throw new BadRequestException(error.message, { diagnostics: error.diagnostics });
      throw error;

    }

  }

  private static records(input: Uint8Array): { record: string[] }[] {

    let csv: string;
    try {

      csv = new TextDecoder('utf-8', { fatal: true }).decode(input);

    } catch {

      throw new ManifestValidationError([{
        row: 1,
        field: 'csv',
        received: 'invalid UTF-8 byte sequence',
        expected: 'valid UTF-8 text',
        code: 'INVALID_UTF8',
        message: 'file could not be decoded',
      }]);

    }

    try {

      const options = { bom: true, info: true, relax_column_count: false, skip_empty_lines: true, trim: true };

      return parse(csv, options) as unknown as { record: string[] }[];

    } catch (error) {

      const details = error as { lines?: unknown; code?: unknown };
      throw new ManifestValidationError([{
        row: Number.isInteger(details.lines) ? (details.lines as number) : 1,
        field: 'csv',
        received: error instanceof Error ? error.message : String(error),
        expected: 'well-formed RFC 4180 CSV',
        code: typeof details.code === 'string' ? details.code : 'CSV_PARSE_ERROR',
        message: 'malformed CSV',
      }]);

    }

  }

  private static rows(records: { record: string[] }[], mapping: CsvMapping): MovieCsvRow[] {

    if (records.length < 2)
      throw new ManifestValidationError([{
        row: 1,
        field: 'csv',
        received: records.length,
        expected: 'a header and at least one movie row',
        code: 'EMPTY_MANIFEST',
        message: 'manifest contains no movies',
      }]);

    const headers = records[0]?.record ?? [];
    const normalized = headers.map((value) => value.trim().toLocaleLowerCase().replace(/[\s_-]+/gu, ''));
    const duplicates = normalized
      .map((value, index) => ({ value, index }))
      .filter(({ value }, index, values) => values.findIndex((candidate) => candidate.value === value) !== index);
    if (duplicates.length)
      throw new ManifestValidationError(duplicates.map(({ index }) => ({
        row: 1,
        field: 'headers' as const,
        received: headers[index],
        expected: 'unique column names',
        code: 'DUPLICATE_HEADER',
        message: 'duplicate or normalized-colliding header',
      })));

    const [title, year, imdb] = ([['title', ['title']], ['year', ['year']], ['imdbId', ['imdbid', 'imdb']]] as const).map(([key, aliases]) => {

      const requested = mapping[key]?.trim().toLocaleLowerCase().replace(/[\s_-]+/gu, '');

      if (requested) return normalized.indexOf(requested);

      return normalized.findIndex((value) => (aliases as readonly string[]).includes(value));

    }) as [number, number, number];
    const missing: ManifestDiagnostic[] = [
      ...(title < 0 ? [{ field: 'title' as const, expected: 'a title header', message: 'required header is missing' }] : []),
      ...(year < 0 ? [{ field: 'year' as const, expected: 'a year header', message: 'required header is missing' }] : []),
      ...(mapping.imdbId && imdb < 0
        ? [{ field: 'imdb_id' as const, expected: `header ${JSON.stringify(mapping.imdbId)}`, message: 'mapped optional header was not found' }]
        : []),
    ].map((item) => ({ row: 1, received: null, code: 'MISSING_HEADER', ...item }));
    if (missing.length) throw new ManifestValidationError(missing);

    const rows: MovieCsvRow[] = [];
    const seen = new Set<string>();
    const errors: ManifestDiagnostic[] = [];
    for (const [index, entry] of records.slice(1).entries()) {

      const rowNumber = index + 2;
      const name = entry.record[title]?.trim() ?? '';
      const rawYear = entry.record[year]?.trim() ?? '';
      const parsedYear = Number(rawYear);
      const imdbId = imdb >= 0 ? (entry.record[imdb]?.trim() ?? '') : '';
      const before = errors.length;
      if (!name)
        errors.push({ row: rowNumber, field: 'title', received: name, expected: 'a non-empty movie title', code: 'EMPTY_TITLE', message: 'value is required' });
      if (!rawYear || !Number.isInteger(parsedYear) || parsedYear < 1888 || parsedYear > 2200)
        errors.push({
          row: rowNumber,
          field: 'year',
          received: rawYear,
          expected: 'an integer between 1888 and 2200',
          code: 'INVALID_YEAR',
          message: 'invalid year',
        });
      if (imdbId && !/^tt\d{7,10}$/iu.test(imdbId))
        errors.push({
          row: rowNumber,
          field: 'imdb_id',
          received: imdbId,
          expected: 'tt followed by 7 to 10 digits, or empty',
          code: 'INVALID_IMDB_ID',
          message: 'invalid IMDb ID',
        });
      const identity = `${name.toLocaleLowerCase()}\u0000${rawYear}`;
      if (name && rawYear && seen.has(identity))
        errors.push({
          row: rowNumber,
          field: 'title',
          received: `${name} (${rawYear})`,
          expected: 'a unique title and year pair',
          code: 'DUPLICATE_MOVIE',
          message: 'duplicate movie',
        });
      seen.add(identity);
      if (errors.length > before) continue;
      const imdbField = imdbId ? { imdbId: imdbId.toLocaleLowerCase() } : {};
      rows.push({ title: name, year: parsedYear, ...imdbField, rowNumber });

    }

    if (errors.length) throw new ManifestValidationError(errors);

    return rows;

  }

}
