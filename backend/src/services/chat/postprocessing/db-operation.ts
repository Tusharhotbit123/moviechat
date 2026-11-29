import { z } from 'zod';

/**
 * A catalog lookup the answer model declares instead of listing movies itself:
 *   <db>{"op":"filter","where":{"runtime":{"lt":90}}}</db>
 * Post-processing validates it against this whitelist, runs it on the
 * database and renders the rows, so every title and number in a list comes
 * from the catalog. The model never writes SQL.
 */

const range = z.union([
  z.number(),
  z
    .object({ lt: z.number(), lte: z.number(), gt: z.number(), gte: z.number() })
    .partial()
    .strict()
    .refine((value) => Object.keys(value).length > 0),
]);

const text = z.string().trim().min(1).max(120);

export const dbOperationSchema = z
  .object({
    op: z.enum(['filter', 'top', 'count', 'filmography', 'related']),
    where: z
      .object({
        year: range,
        runtime: range,
        genre: text,
        language: text,
        country: text,
        director: text,
        actor: text,
        composer: text,
        writer: text,
      })
      .partial()
      .strict()
      .default({}),
    sort: z
      .object({
        field: z.enum(['year', 'runtime', 'box_office', 'title']),
        direction: z.enum(['asc', 'desc']).default('desc'),
      })
      .strict()
      .optional(),
    limit: z.number().int().min(1).max(20).default(10),
    exclude: z.array(text).max(10).default([]),
    movie: text.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    const criteria = Object.keys(value.where).length;
    if (value.op === 'related' && !value.movie)
      context.addIssue({ code: 'custom', message: 'related needs a movie' });
    if (value.op === 'top' && !value.sort)
      context.addIssue({ code: 'custom', message: 'top needs a sort' });
    if ((value.op === 'filter' || value.op === 'filmography') && !criteria)
      context.addIssue({
        code: 'custom',
        message: `${value.op} needs at least one where field`,
      });
  });

export type DbOperation = z.infer<typeof dbOperationSchema>;

export type DbRow = Readonly<{
  movieId: string;
  title: string;
  year: number | null;
  runtimeMinutes: number | null;
  boxOffice: number | null;
  wikipediaUrl: string;
}>;

export type DbResult = Readonly<{ rows: readonly DbRow[]; count: number | null }>;

const TAG = /<db>\s*([\s\S]*?)\s*<\/db>/iu;

/**
 * Splits the model's reply into its own text and the declared operation.
 * `invalid` is true when a <db> block exists but fails the whitelist.
 */
export const extractDbOperation = (
  reply: string,
): Readonly<{ text: string; operation: DbOperation | null; invalid: boolean }> => {
  const match = TAG.exec(reply);
  if (!match) return { text: reply, operation: null, invalid: false };
  const text = reply.replace(TAG, '').trim();
  try {
    const parsed = dbOperationSchema.safeParse(JSON.parse(match[1] ?? ''));

    return parsed.success
      ? { text, operation: parsed.data, invalid: false }
      : { text, operation: null, invalid: true };
  } catch {
    return { text, operation: null, invalid: true };
  }
};

const money = (value: number): string =>
  value >= 1e9
    ? `$${(value / 1e9).toFixed(2).replace(/\.?0+$/u, '')} billion`
    : `$${(value / 1e6).toFixed(1).replace(/\.0$/u, '')} million`;

/** The rows as list lines, showing the field the operation filtered or sorted on. */
export const renderDbResult = (operation: DbOperation, result: DbResult): string => {
  if (operation.op === 'count') return `${result.count ?? 0} movies.`;
  if (!result.rows.length)
    return "I couldn't find any movies matching that in the knowledge base.";
  const shown =
    operation.sort?.field ?? (operation.where.runtime !== undefined ? 'runtime' : null);

  return result.rows
    .map(({ title, year, runtimeMinutes, boxOffice }) => {
      const extra =
        shown === 'runtime' && runtimeMinutes
          ? `, ${runtimeMinutes} min`
          : shown === 'box_office' && boxOffice
            ? `, ${money(boxOffice)}`
            : '';

      return `- ${title}${year ? ` (${year})` : ''}${extra}`;
    })
    .join('\n');
};
