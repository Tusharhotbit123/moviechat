import { parse } from "csv-parse/browser/esm/sync";

export const MAX_CSV_BYTES = 10 * 1024 * 1024;

const acceptedMimeTypes = new Set([
  "",
  "application/csv",
  "application/octet-stream",
  "application/vnd.ms-excel",
  "text/csv",
  "text/plain",
]);

const normalizeHeader = (value) =>
  value
    .trim()
    .toLocaleLowerCase()
    .replace(/[\s_-]+/g, "");

const diagnostic = (row, field, received, expected, code, message) => ({
  row,
  field,
  received,
  expected,
  code,
  message,
});

export const formatManifestDiagnostics = (diagnostics) => {
  const grouped = new Map();
  for (const item of diagnostics) {
    const values = grouped.get(item.row) ?? [];
    values.push(item);
    grouped.set(item.row, values);
  }

  return [...grouped.entries()]
    .map(([row, values]) =>
      [
        `Row ${row}`,
        ...values.map(
          (item) =>
            `- ${item.field}: ${item.message} (received ${JSON.stringify(item.received)}; expected ${item.expected}; code ${item.code})`,
        ),
      ].join("\n"),
    )
    .join("\n");
};

export class ManifestValidationError extends Error {
  constructor(message, diagnostics) {
    super(message);
    this.name = "ManifestValidationError";
    this.diagnostics = diagnostics;
  }
}

export const isAcceptedCsvFile = ({ name, type = "" }) =>
  name.toLocaleLowerCase().endsWith(".csv") &&
  acceptedMimeTypes.has(type.toLocaleLowerCase());

export const decodeUtf8Csv = (input) => {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(input);
  } catch {
    const details = [
      diagnostic(
        1,
        "csv",
        "invalid UTF-8 byte sequence",
        "valid UTF-8 text",
        "INVALID_UTF8",
        "file could not be decoded",
      ),
    ];
    throw new ManifestValidationError(
      formatManifestDiagnostics(details),
      details,
    );
  }
};

const parseRecords = (csv) => {
  try {
    return parse(csv, {
      bom: true,
      info: true,
      relax_column_count: false,
      skip_empty_lines: true,
      trim: true,
    });
  } catch (error) {
    const row = Number.isInteger(error?.lines) ? error.lines : 1;
    const details = [
      diagnostic(
        row,
        "csv",
        error instanceof Error ? error.message : String(error),
        "well-formed RFC 4180 CSV",
        error?.code || "CSV_PARSE_ERROR",
        "malformed CSV",
      ),
    ];
    throw new ManifestValidationError(
      formatManifestDiagnostics(details),
      details,
    );
  }
};

const resolveColumns = (headers, mapping) => {
  const normalized = headers.map(normalizeHeader);
  const duplicates = normalized
    .map((value, index) => ({ value, index }))
    .filter(
      ({ value }, index, values) =>
        values.findIndex((candidate) => candidate.value === value) !== index,
    );
  if (duplicates.length) {
    const details = duplicates.map(({ index }) =>
      diagnostic(
        1,
        "headers",
        headers[index],
        "unique column names",
        "DUPLICATE_HEADER",
        "duplicate or normalized-colliding header",
      ),
    );
    throw new ManifestValidationError(
      formatManifestDiagnostics(details),
      details,
    );
  }
  const find = (requested, aliases) => {
    const target = requested ? normalizeHeader(requested) : undefined;

    return target
      ? normalized.indexOf(target)
      : normalized.findIndex((value) => aliases.includes(value));
  };
  const title = find(mapping.title, ["title"]);
  const year = find(mapping.year, ["year"]);
  const imdbId = find(mapping.imdbId, ["imdbid", "imdb"]);
  const details = [];
  if (title < 0)
    details.push(
      diagnostic(
        1,
        "title",
        null,
        "a title header",
        "MISSING_HEADER",
        "required header is missing",
      ),
    );
  if (year < 0)
    details.push(
      diagnostic(
        1,
        "year",
        null,
        "a year header",
        "MISSING_HEADER",
        "required header is missing",
      ),
    );
  if (mapping.imdbId && imdbId < 0)
    details.push(
      diagnostic(
        1,
        "imdb_id",
        null,
        `header ${JSON.stringify(mapping.imdbId)}`,
        "MISSING_HEADER",
        "mapped optional header was not found",
      ),
    );
  if (details.length)
    throw new ManifestValidationError(
      formatManifestDiagnostics(details),
      details,
    );

  return { title, year, imdbId };
};

export const parseMovieManifest = (csv, mapping = {}) => {
  if (typeof csv !== "string") {
    const details = [
      diagnostic(
        1,
        "csv",
        typeof csv,
        "UTF-8 CSV text",
        "INVALID_INPUT",
        "manifest must be text",
      ),
    ];
    throw new ManifestValidationError(
      formatManifestDiagnostics(details),
      details,
    );
  }
  const records = parseRecords(csv);
  if (records.length < 2) {
    const details = [
      diagnostic(
        1,
        "csv",
        records.length,
        "a header and at least one movie row",
        "EMPTY_MANIFEST",
        "manifest contains no movies",
      ),
    ];
    throw new ManifestValidationError(
      formatManifestDiagnostics(details),
      details,
    );
  }
  const headers = records[0].record;
  const columns = resolveColumns(headers, mapping);
  const rows = [];
  const seen = new Set();
  const errors = [];
  for (const [index, entry] of records.slice(1).entries()) {
    const rowNumber = index + 2;
    const title = entry.record[columns.title]?.trim() ?? "";
    const rawYear = entry.record[columns.year]?.trim() ?? "";
    const year = Number(rawYear);
    const imdbId =
      columns.imdbId >= 0 ? (entry.record[columns.imdbId]?.trim() ?? "") : "";
    if (!title)
      errors.push(
        diagnostic(
          rowNumber,
          "title",
          title,
          "a non-empty movie title",
          "EMPTY_TITLE",
          "value is required",
        ),
      );
    if (!rawYear || !Number.isInteger(year) || year < 1888 || year > 2200)
      errors.push(
        diagnostic(
          rowNumber,
          "year",
          rawYear,
          "an integer between 1888 and 2200",
          "INVALID_YEAR",
          "invalid year",
        ),
      );
    if (imdbId && !/^tt\d{7,10}$/i.test(imdbId))
      errors.push(
        diagnostic(
          rowNumber,
          "imdb_id",
          imdbId,
          "tt followed by 7 to 10 digits, or empty",
          "INVALID_IMDB_ID",
          "invalid IMDb ID",
        ),
      );
    const identity = `${title.toLocaleLowerCase()}\u0000${rawYear}`;
    if (title && rawYear && seen.has(identity))
      errors.push(
        diagnostic(
          rowNumber,
          "title",
          `${title} (${rawYear})`,
          "a unique title and year pair",
          "DUPLICATE_MOVIE",
          "duplicate movie",
        ),
      );
    seen.add(identity);
    if (errors.some((item) => item.row === rowNumber)) continue;
    rows.push({
      title,
      year,
      ...(imdbId ? { imdbId: imdbId.toLocaleLowerCase() } : {}),
      rowNumber,
    });
  }
  if (errors.length)
    throw new ManifestValidationError(
      formatManifestDiagnostics(errors),
      errors,
    );

  return rows;
};
