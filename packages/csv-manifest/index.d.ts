export const MAX_CSV_BYTES: number;

export type ManifestField = "csv" | "headers" | "title" | "year" | "imdb_id";

export interface ManifestDiagnostic {
  row: number;
  field: ManifestField;
  received: unknown;
  expected: string;
  code: string;
  message: string;
}

export interface MovieManifestRow {
  title: string;
  year: number;
  imdbId?: string;
  rowNumber: number;
}

export interface ManifestColumnMapping {
  title?: string | undefined;
  year?: string | undefined;
  imdbId?: string | undefined;
}

export class ManifestValidationError extends Error {
  readonly diagnostics: ManifestDiagnostic[];
  constructor(message: string, diagnostics: ManifestDiagnostic[]);
}

export function parseMovieManifest(
  csv: string,
  mapping?: ManifestColumnMapping,
): MovieManifestRow[];

export function formatManifestDiagnostics(
  diagnostics: ManifestDiagnostic[],
): string;

export function isAcceptedCsvFile(file: {
  name: string;
  type?: string;
}): boolean;

export function decodeUtf8Csv(input: ArrayBuffer | ArrayBufferView): string;
