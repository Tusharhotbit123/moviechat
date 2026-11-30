export type ManifestField = 'csv' | 'headers' | 'title' | 'year' | 'imdb_id';

/** One problem found in a movie CSV: where it is, what was there, what was expected. */
export type ManifestDiagnostic = Readonly<{
  row: number;
  field: ManifestField;
  received: unknown;
  expected: string;
  code: string;
  message: string;
}>;

/** A movie CSV that can't be ingested; the message lists every problem by row. */
export class ManifestValidationError extends Error {
  readonly diagnostics: readonly ManifestDiagnostic[];

  constructor(diagnostics: readonly ManifestDiagnostic[]) {
    const byRow = new Map<number, ManifestDiagnostic[]>();
    for (const item of diagnostics)
      byRow.set(item.row, [...(byRow.get(item.row) ?? []), item]);
    super(
      [...byRow.entries()]
        .map(([row, items]) =>
          [
            `Row ${row}`,
            ...items.map(
              (item) =>
                `- ${item.field}: ${item.message} (received ${JSON.stringify(item.received)}; expected ${item.expected}; code ${item.code})`,
            ),
          ].join('\n'),
        )
        .join('\n'),
    );
    this.name = 'ManifestValidationError';
    this.diagnostics = diagnostics;
  }
}
