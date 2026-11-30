import { parse } from 'csv-parse/sync';
import { type ManifestDiagnostic, ManifestValidationError } from '@/config/errors';

/**
 * The movie CSV an ingestion starts from: a header row with title and year
 * (and optionally an IMDb ID), then one movie per row. Formerly the shared
 * @moviechat/csv-manifest package.
 */

export type ManifestColumnMapping = Readonly<{
  title?: string | undefined;
  year?: string | undefined;
  imdbId?: string | undefined;
}>;

export type MovieManifestRow = Readonly<{
  title: string;
  year: number;
  imdbId?: string;
  rowNumber: number;
}>;

const normalizeHeader = (value: string) =>
  value
    .trim()
    .toLocaleLowerCase()
    .replace(/[\s_-]+/gu, '');

const fail = (details: ManifestDiagnostic[]): never => {
  throw new ManifestValidationError(details);
};

export const decodeUtf8Csv = (input: Uint8Array): string => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(input);
  } catch {
    return fail([
      {
        row: 1,
        field: 'csv',
        received: 'invalid UTF-8 byte sequence',
        expected: 'valid UTF-8 text',
        code: 'INVALID_UTF8',
        message: 'file could not be decoded',
      },
    ]);
  }
};

const parseRecords = (csv: string): { record: string[] }[] => {
  try {
    return parse(csv, {
      bom: true,
      info: true,
      relax_column_count: false,
      skip_empty_lines: true,
      trim: true,
    }) as unknown as { record: string[] }[];
  } catch (error) {
    const details = error as { lines?: unknown; code?: unknown };

    return fail([
      {
        row: Number.isInteger(details.lines) ? (details.lines as number) : 1,
        field: 'csv',
        received: error instanceof Error ? error.message : String(error),
        expected: 'well-formed RFC 4180 CSV',
        code: typeof details.code === 'string' ? details.code : 'CSV_PARSE_ERROR',
        message: 'malformed CSV',
      },
    ]);
  }
};

const resolveColumns = (headers: string[], mapping: ManifestColumnMapping) => {
  const normalized = headers.map(normalizeHeader);
  const duplicates = normalized
    .map((value, index) => ({ value, index }))
    .filter(
      ({ value }, index, values) => values.findIndex((c) => c.value === value) !== index,
    );
  if (duplicates.length)
    fail(
      duplicates.map(({ index }) => ({
        row: 1,
        field: 'headers' as const,
        received: headers[index],
        expected: 'unique column names',
        code: 'DUPLICATE_HEADER',
        message: 'duplicate or normalized-colliding header',
      })),
    );
  const find = (requested: string | undefined, aliases: string[]) => {
    const target = requested ? normalizeHeader(requested) : undefined;

    return target
      ? normalized.indexOf(target)
      : normalized.findIndex((value) => aliases.includes(value));
  };
  const title = find(mapping.title, ['title']);
  const year = find(mapping.year, ['year']);
  const imdbId = find(mapping.imdbId, ['imdbid', 'imdb']);
  const missing = (
    field: 'title' | 'year' | 'imdb_id',
    expected: string,
    message: string,
  ) => ({
    row: 1,
    field,
    received: null,
    expected,
    code: 'MISSING_HEADER',
    message,
  });
  const details: ManifestDiagnostic[] = [
    ...(title < 0
      ? [missing('title', 'a title header', 'required header is missing')]
      : []),
    ...(year < 0 ? [missing('year', 'a year header', 'required header is missing')] : []),
    ...(mapping.imdbId && imdbId < 0
      ? [
          missing(
            'imdb_id',
            `header ${JSON.stringify(mapping.imdbId)}`,
            'mapped optional header was not found',
          ),
        ]
      : []),
  ];
  if (details.length) fail(details);

  return { title, year, imdbId };
};

/** Parses and validates a movie CSV; throws ManifestValidationError listing every bad row. */
export const parseMovieManifest = (
  csv: string,
  mapping: ManifestColumnMapping = {},
): MovieManifestRow[] => {
  const records = parseRecords(csv);
  if (records.length < 2)
    fail([
      {
        row: 1,
        field: 'csv',
        received: records.length,
        expected: 'a header and at least one movie row',
        code: 'EMPTY_MANIFEST',
        message: 'manifest contains no movies',
      },
    ]);
  const columns = resolveColumns(records[0]?.record ?? [], mapping);
  const rows: MovieManifestRow[] = [];
  const seen = new Set<string>();
  const errors: ManifestDiagnostic[] = [];
  for (const [index, entry] of records.slice(1).entries()) {
    const rowNumber = index + 2;
    const title = entry.record[columns.title]?.trim() ?? '';
    const rawYear = entry.record[columns.year]?.trim() ?? '';
    const year = Number(rawYear);
    const imdbId =
      columns.imdbId >= 0 ? (entry.record[columns.imdbId]?.trim() ?? '') : '';
    const before = errors.length;
    if (!title)
      errors.push({
        row: rowNumber,
        field: 'title',
        received: title,
        expected: 'a non-empty movie title',
        code: 'EMPTY_TITLE',
        message: 'value is required',
      });
    if (!rawYear || !Number.isInteger(year) || year < 1888 || year > 2200)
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
    const identity = `${title.toLocaleLowerCase()}\u0000${rawYear}`;
    if (title && rawYear && seen.has(identity))
      errors.push({
        row: rowNumber,
        field: 'title',
        received: `${title} (${rawYear})`,
        expected: 'a unique title and year pair',
        code: 'DUPLICATE_MOVIE',
        message: 'duplicate movie',
      });
    seen.add(identity);
    if (errors.length > before) continue;
    rows.push({
      title,
      year,
      ...(imdbId ? { imdbId: imdbId.toLocaleLowerCase() } : {}),
      rowNumber,
    });
  }
  if (errors.length) fail(errors);

  return rows;
};
