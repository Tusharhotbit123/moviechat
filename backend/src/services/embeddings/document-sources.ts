import { BadRequestException } from '@/exceptions';
import type { RawDocument } from '@/interfaces/embeddings';
import { logger } from '@/logger';
import { parse } from 'csv-parse/sync';

type CsvInput = {
  csv: string;
  fileName?: string;
  mapping?: { title?: string; content?: string; sourceUri?: string; externalId?: string };
};

export class CsvDocumentSource {
  static readonly type = 'csv';

  static async extract(input: unknown): Promise<RawDocument[]> {
    if (
      !input ||
      typeof input !== 'object' ||
      typeof (input as CsvInput).csv !== 'string'
    )
      throw new BadRequestException('Invalid CSV input');
    const { csv, fileName = 'upload.csv', mapping = {} } = input as CsvInput;
    let rows: Record<string, string>[];
    try {
      rows = parse(csv, {
        columns: true,
        bom: true,
        skip_empty_lines: true,
        trim: true,
        relax_column_count: false,
      });
    } catch (error) {
      throw new BadRequestException(
        `CSV parsing failed: ${error instanceof Error ? error.message : 'invalid file'}`,
      );
    }
    if (!rows.length) throw new BadRequestException('CSV contains no data rows');
    const headers = Object.keys(rows[0]!);
    const pick = (
      requested: string | undefined,
      candidates: string[],
      required = false,
    ) => {
      const column = requested ?? candidates.find((name) => headers.includes(name));
      if (required && (!column || !headers.includes(column)))
        throw new BadRequestException(
          `Missing required CSV column (${candidates.join(' or ')})`,
        );
      if (column && !headers.includes(column))
        throw new BadRequestException(`CSV column "${column}" was not found`);

      return column;
    };
    const titleColumn = pick(mapping.title, ['title', 'name'], true)!;
    const contentColumn = pick(
      mapping.content,
      ['content', 'overview', 'description', 'plot'],
      true,
    )!;
    const uriColumn = pick(mapping.sourceUri, ['sourceUri', 'source_uri', 'url']);
    const idColumn = pick(mapping.externalId, [
      'externalId',
      'external_id',
      'id',
      'tmdb_id',
    ]);

    const skippedRows: number[] = [];
    const documents = rows.flatMap((row, index): RawDocument[] => {
      const title = row[titleColumn]?.trim();
      if (!title) {
        skippedRows.push(index + 2);

        return [];
      }
      const content =
        row[contentColumn]?.trim() ||
        Object.entries(row)
          .filter(([key, value]) => key !== titleColumn && value.trim())
          .map(([key, value]) => `${key}: ${value.trim()}`)
          .join('. ') ||
        title;
      const externalId = idColumn ? row[idColumn]?.trim() : undefined;
      const sourceUri =
        (uriColumn ? row[uriColumn]?.trim() : undefined) ||
        `csv:${fileName}:${externalId || index + 1}`;
      const metadata = Object.fromEntries(
        Object.entries(row).filter(
          ([key]) => ![titleColumn, contentColumn, uriColumn].includes(key),
        ),
      );

      return [
        {
          sourceType: CsvDocumentSource.type,
          sourceUri,
          ...(externalId ? { externalId } : {}),
          title,
          content,
          metadata,
        },
      ];
    }) as RawDocument[] & { warnings?: string[] };
    if (!documents.length)
      throw new BadRequestException('CSV contains no rows with a usable title');
    if (skippedRows.length)
      logger.warn(
        {
          fileName,
          skippedCount: skippedRows.length,
          sampleRows: skippedRows.slice(0, 20),
        },
        'Skipped CSV rows without a title',
      );
    if (skippedRows.length)
      documents.warnings = [
        `Skipped ${skippedRows.length.toLocaleString()} rows without a title (sample rows: ${skippedRows.slice(0, 20).join(', ')})`,
      ];

    return documents;
  }
}

export class TmdbDocumentSource {
  static readonly type = 'tmdb';

  static async extract(input: unknown): Promise<RawDocument[]> {
    if (!input || typeof input !== 'object')
      throw new BadRequestException('Invalid TMDB document');

    const item = input as Record<string, unknown>;
    const id = Number(item.id);
    const mediaType = item.media_type === 'tv' ? 'tv' : 'movie';
    const title = String(item.title ?? item.name ?? '').trim();
    const overview = String(item.overview ?? '').trim();
    if (!Number.isInteger(id) || !title || !overview)
      throw new BadRequestException('TMDB document requires id, title, and overview');

    const named = (value: unknown, limit = 20): string[] =>
      Array.isArray(value)
        ? value
            .slice(0, limit)
            .map((entry) =>
              entry && typeof entry === 'object' && 'name' in entry
                ? String(entry.name)
                : '',
            )
            .filter(Boolean)
        : [];
    const credits =
      item.credits && typeof item.credits === 'object'
        ? (item.credits as Record<string, unknown>)
        : {};
    const keywordContainer =
      item.keywords && typeof item.keywords === 'object'
        ? (item.keywords as Record<string, unknown>)
        : {};
    const keywords = named(keywordContainer.keywords ?? keywordContainer.results);
    const facts = [
      `Title: ${title}`,
      `Type: ${mediaType === 'tv' ? 'TV series' : 'Movie'}`,
      `Overview: ${overview}`,
      `Release date: ${String(item.release_date ?? item.first_air_date ?? 'Unknown')}`,
      `Genres: ${named(item.genres).join(', ') || 'Unknown'}`,
      `Cast: ${named(credits.cast, 15).join(', ') || 'Unknown'}`,
      `Crew: ${named(credits.crew, 12).join(', ') || 'Unknown'}`,
      `Keywords: ${keywords.join(', ') || 'None'}`,
      `Rating: ${String(item.vote_average ?? 'Unknown')} from ${String(item.vote_count ?? 0)} votes`,
      `Runtime: ${String(item.runtime ?? 'Unknown')} minutes`,
      `Tagline: ${String(item.tagline ?? '')}`,
    ];

    return [
      {
        sourceType: TmdbDocumentSource.type,
        sourceUri: `tmdb:${mediaType}:${id}`,
        externalId: String(id),
        title,
        content: facts.join('\n'),
        metadata: {
          tmdbId: id,
          mediaType,
          popularity: item.popularity ?? null,
          voteAverage: item.vote_average ?? null,
          releaseDate: item.release_date ?? item.first_air_date ?? null,
          posterPath: item.poster_path ?? null,
          sourceUpdatedAt: new Date().toISOString(),
        },
      },
    ];
  }
}
export class JsonDocumentSource {
  static readonly type = 'json';

  static async extract(input: unknown): Promise<RawDocument[]> {
    const rows = Array.isArray(input) ? input : [input];

    return rows.map((row, i) => {
      if (!row || typeof row !== 'object')
        throw new BadRequestException('Invalid JSON document');
      const r = row as Record<string, unknown>;

      return {
        sourceType: JsonDocumentSource.type,
        sourceUri: String(r.sourceUri ?? `json:${i}`),
        title: String(r.title ?? 'Untitled'),
        content: String(r.content ?? ''),
        metadata: (r.metadata as Record<string, unknown>) ?? {},
      };
    });
  }
}
export class MarkdownDocumentSource {
  static readonly type = 'markdown';

  static async extract(input: unknown): Promise<RawDocument[]> {
    if (!input || typeof input !== 'object')
      throw new BadRequestException('Invalid markdown input');
    const r = input as Record<string, unknown>;

    return [
      {
        sourceType: MarkdownDocumentSource.type,
        sourceUri: String(r.sourceUri ?? 'inline:markdown'),
        title: String(r.title ?? 'Untitled'),
        content: String(r.content ?? ''),
        metadata: {},
      },
    ];
  }
}
