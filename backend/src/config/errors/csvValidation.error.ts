export type CsvField = 'csv' | 'headers' | 'title' | 'year' | 'imdb_id';

/** One problem found in a movie CSV: where it is, what was there, what was expected. */
export type CsvProblem = Readonly<{
  row: number;
  field: CsvField;
  received: unknown;
  expected: string;
  code: string;
  message: string;
}>;

/** A movie CSV that can't be ingested; the message has one line per problem. */
export class CsvValidationError extends Error {

  constructor(readonly diagnostics: readonly CsvProblem[]) {

    super(diagnostics
      .map((item) => `Row ${item.row} ${item.field}: ${item.message} (received ${JSON.stringify(item.received)}, expected ${item.expected})`)
      .join('\n'));

  }

}
