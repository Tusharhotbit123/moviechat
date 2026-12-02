import { z } from 'zod';

const DB_TAG = /<db>\s*([\s\S]*?)\s*<\/db>/iu;
const LONE_TAG = /<\/?[a-z][\w-]*(?:\s[^<>]*)?\/?>/giu;
const BRACKETED = /【([^】†\n]{1,40})(?:†[^】\n]*)?】/gu;
const CITATION_GROUP = /\[([^\]\n]{1,40})\]/gu;
const CITATION = /\[(F?\d+)\]/gu;
const LINK_SCHEME = /\]\(\s*([a-z][\w+.-]*):(?:[^()]|\([^()]*\))*\)/giu;
const SAFE_SCHEMES = new Set(['http', 'https', 'mailto']);
const NO_MATCHES = 'I couldn\'t find any movies matching that in the knowledge base.';

const range = z.union([
  z.number(),
  z.object({ lt: z.number(), lte: z.number(), gt: z.number(), gte: z.number() })
    .partial()
    .strict()
    .refine((value) => Object.keys(value).length > 0),
]);
const name = z.string().trim().min(1).max(120);
/** One name or several; a lookup with several needs all of them ("movies with both X and Y"). */
const names = z
  .union([name, z.array(name).min(1).max(5)])
  .transform((value) => (Array.isArray(value) ? value : [value]));
const people = { director: names, actor: names, composer: names, writer: names };
const operationSchema = z
  .object({
    op: z.enum(['filter', 'top', 'count', 'filmography', 'related']),
    where: z
      .object({
        year: range,
        runtime: range,
        genre: name,
        language: name,
        country: name,
        collection: name,
        company: name,
        subject: name,
        ...people,
        title: z.array(name).min(1).max(10),
        not: z.object({ genre: names, company: names, subject: names, ...people }).partial().strict(),
      })
      .partial()
      .strict()
      .default({}),
    // "box_office" on its own is read as {"field": "box_office"}.
    sort: z.preprocess(
      (value) => (typeof value === 'string' ? { field: value } : value),
      z
        .object({ field: z.enum(['year', 'runtime', 'box_office', 'title']), direction: z.enum(['asc', 'desc']).default('desc') })
        .strict()
        .optional(),
    ),
    limit: z.number().int().min(1).max(20).default(10),
    exclude: z.array(name).max(10).default([]),
    movie: name.optional(),
  })
  .strict()
  .superRefine(({ op, where, sort, movie }, context) => {

    const hasCriteria = Object.keys(where).length > 0;
    if (op === 'related' && !movie) context.addIssue({ code: 'custom', path: ['movie'], message: 'related needs a movie' });
    if (op === 'top' && !sort) context.addIssue({ code: 'custom', path: ['sort'], message: 'top needs a sort' });
    if ((op === 'filter' || op === 'filmography') && !hasCriteria)
      context.addIssue({ code: 'custom', path: ['where'], message: `${op} needs at least one where field` });

  });

export type DbOperation = z.infer<typeof operationSchema>;

export type DbRow = Readonly<{
  movieId: string;
  title: string;
  year: number | null;
  runtimeMinutes: number | null;
  boxOffice: number | null;
  wikipediaUrl: string;
}>;

export type DbResult = Readonly<{ rows: readonly DbRow[]; count: number | null }>;

/** `error` says why a <db> lookup was refused (field, what was sent, what is allowed), so the model can fix it. */
type ReadOperation = Readonly<{ operation: DbOperation | null; error: string | null }>;
export type ParsedReply = ReadOperation & Readonly<{ text: string; invalid: boolean }>;

type Ref = Readonly<{ ref: string }>;
type Finished<T extends Ref> = Readonly<{ message: string; cited: readonly T[] }>;

export class PostprocessingService {

  private static readOperation(json: string): ReadOperation {

    let value: unknown;
    try {

      value = JSON.parse(json);

    } catch {

      const notJson: ReadOperation = { operation: null, error: 'the <db> block is not valid JSON' };

      return notJson;

    }
    const parsed = operationSchema.safeParse(value);
    const issues = parsed.success
      ? []
      : parsed.error.issues.map((issue) => {

          const field = issue.path.join('.') || 'operation';
          const sent = issue.path.reduce<unknown>((node, key) =>
            (node && typeof node === 'object' ? (node as Record<string | number, unknown>)[key] : undefined), value);
          const shown = sent === undefined ? '' : ` (sent ${JSON.stringify(sent).slice(0, 80)})`;

          const described = `${field}: ${issue.message}${shown}`;

          return described;

        });
    const read: ReadOperation = { operation: parsed.success ? parsed.data : null, error: issues.length ? issues.join('; ') : null };

    return read;

  }

  private static normalizeCitations(text: string): string {

    const normalized = text
      .replace(LONE_TAG, '')
      .replace(BRACKETED, '[$1]')
      .replace(CITATION_GROUP, (group, inside: string) => {

        const labels = inside
          .split(/\s*[,;]\s*|\s+and\s+/u)
          .map((label) => label.trim().replace(/^(?:s|source)\s*(?=\d)/iu, ''));
        const split = labels.every((label) => /^F?\d+$/u.test(label)) ? labels.map((label) => `[${label}]`).join('') : group;

        return split;

      })
      .trim();

    return normalized;

  }

  private static clean(text: string): string {

    const lines = text
      .normalize('NFKC')
      .replace(/\r\n?/gu, '\n')
      .replace(/[^\P{Cc}\t\n]/gu, '')
      .split('\n')
      .map((line) => line.replace(/[ \t]+$/u, ''))
      .join('\n')
      .trim();
    const paragraphs = lines.split(/\n{2,}/u);
    const unique = paragraphs.filter((paragraph, index) =>
      index === 0 || paragraph.toLocaleLowerCase() !== paragraphs[index - 1]?.toLocaleLowerCase());
    const cleaned = unique.join('\n\n');

    return cleaned;

  }

  private static stripUnsafeMarkup(text: string): string {

    const safe = text
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, '')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, '')
      .replace(LINK_SCHEME, (link, scheme: string) => (SAFE_SCHEMES.has(scheme.toLowerCase()) ? link : '](about:blank)'));
    const fences = safe.match(/```/gu)?.length ?? 0;
    const closed = fences % 2 === 0 ? safe : `${safe}\n\`\`\``;

    return closed;

  }

  private static mapCitations<T extends Ref>(text: string, references: readonly T[]): Finished<T> {

    const byRef = new Map(references.map((reference) => [reference.ref, reference]));
    const order: string[] = [];
    const message = text
      .replace(CITATION, (_, ref: string) => {

        if (!byRef.has(ref)) return '';
        if (!order.includes(ref)) order.push(ref);
        const number = `[${order.indexOf(ref) + 1}]`;

        return number;

      })
      .replace(/(\[\d+\])\s*,\s*(?=\[\d+\])/gu, '$1')
      .replace(/(\[\d+\])(?:\s*\1)+/gu, '$1')
      .replace(/[ \t]+([.,;:!?])/gu, '$1');
    const cited = order.flatMap((ref) => byRef.get(ref) ?? []);
    const finished: Finished<T> = { message, cited };

    return finished;

  }

  private static money(value: number): string {

    const billions = `$${(value / 1e9).toFixed(2).replace(/\.?0+$/u, '')} billion`;
    const millions = `$${(value / 1e6).toFixed(1).replace(/\.0$/u, '')} million`;
    const amount = value >= 1e9 ? billions : millions;

    return amount;

  }

  static parse(reply: string): ParsedReply {

    const json = DB_TAG.exec(reply)?.[1];
    const read = json === undefined ? null : PostprocessingService.readOperation(json);
    const { operation = null, error = null } = read ?? {};
    const text = PostprocessingService.normalizeCitations(reply.replace(DB_TAG, ''));

    const parsed: ParsedReply = { text, operation, invalid: json !== undefined && !operation, error };

    return parsed;

  }

  static listRows(operation: DbOperation, result: DbResult): string {

    if (operation.op === 'count') return `${result.count ?? 0} movies.`;
    if (!result.rows.length) return NO_MATCHES;

    const shown = operation.sort?.field ?? (operation.where.runtime !== undefined ? 'runtime' : null);

    const lines = result.rows.map(({ title, year, runtimeMinutes, boxOffice }) => {

      const runtime = shown === 'runtime' && runtimeMinutes ? `, ${runtimeMinutes} min` : '';
      const gross = shown === 'box_office' && boxOffice ? `, ${PostprocessingService.money(boxOffice)}` : '';
      const line = `- ${title}${year ? ` (${year})` : ''}${runtime}${gross}`;

      return line;

    });
    const list = lines.join('\n');

    return list;

  }

  static finish<T extends Ref>(answer: string, references: readonly T[]): Finished<T> {

    const cleaned = PostprocessingService.clean(answer);
    const safe = PostprocessingService.stripUnsafeMarkup(cleaned);
    const finished = PostprocessingService.mapCitations(safe, references);

    return finished;

  }

}
