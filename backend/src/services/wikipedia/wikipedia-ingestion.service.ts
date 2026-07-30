import { logger } from '@/logger';
import { prisma } from '@/config';
import { CanonicalMovieParser } from './canonical-movie-parser.service.js';
import { ChunkGenerator } from './chunk-generator.service.js';
import { CsvIngestionService } from './csv-ingestion.service.js';
import { InfoboxExtractor } from './infobox-extractor.service.js';
import { MediaWikiClient } from './mediawiki-client.service.js';
import { WikipediaPersistenceService } from './persistence.service.js';
import { SectionExtractor } from './section-extractor.service.js';
import type {
  IngestionCheckpointResult,
  IngestionEvent,
  IngestionRunResult,
  WikipediaMovie,
} from './types.js';
import { WikipediaResolver } from './wikipedia-resolver.service.js';

export class WikipediaIngestionService {
  static async ingest(
    input: unknown,
    progress?: (processed: number, total: number) => Promise<void>,
    log?: (message: string) => Promise<void>,
    event?: (value: IngestionEvent) => Promise<void>,
    checkpoint?: () => Promise<IngestionCheckpointResult>,
  ): Promise<IngestionRunResult> {
    if (
      !input ||
      typeof input !== 'object' ||
      typeof (input as { csv?: unknown }).csv !== 'string'
    )
      throw new Error('Wikipedia ingestion requires CSV input');
    const manifest = input as {
      csv: string;
      mapping?: { title?: string; year?: string; imdbId?: string };
    };
    const movies = CsvIngestionService.parse(manifest.csv, manifest.mapping);
    MediaWikiClient.setLogSink(log);
    const ids: string[] = [];
    let cancelled = false;
    let interrupted = false;
    try {
      for (const [index, row] of movies.entries()) {
        if (checkpoint) {
          const control = await checkpoint();
          if (control !== 'continue') {
            cancelled = control === 'cancel';
            interrupted = control === 'shutdown';
            break;
          }
        }
        const startedAt = Date.now();
        const publish = (
          stage: IngestionEvent['stage'],
          details: Partial<IngestionEvent> = {},
        ) =>
          event?.({
            index,
            total: movies.length,
            movie: row.title,
            year: row.year,
            stage,
            ...details,
          });
        try {
          await publish('resolving');
          await log?.(`Resolving Wikipedia article for ${row.title} (${row.year})`);
          const page = await WikipediaResolver.resolve(row, async () => {
            await publish('fetching');
            await log?.(`Fetching Wikipedia article candidate for ${row.title}`);
          });
          const unchanged = await WikipediaPersistenceService.isUnchanged(
            page.pageId,
            page.revisionId,
          );
          if (unchanged) {
            ids.push(unchanged);
            const message = `Skipped unchanged page ${page.title} (revision ${page.revisionId})`;
            logger.info({ pageId: page.pageId, revisionId: page.revisionId }, message);
            await log?.(message);
            await publish('skipped', {
              article: page.title,
              sourceUrl: page.sourceUrl,
              durationMs: Date.now() - startedAt,
            });
          } else {
            await publish('extracting', {
              article: page.title,
              sourceUrl: page.sourceUrl,
            });
            await log?.(`Extracting infobox and article sections from ${page.title}`);
            const infobox = InfoboxExtractor.extract(page.wikitext);
            const extractedSections = SectionExtractor.extract(page.html);
            const infoboxSection = Object.keys(infobox).length
              ? [
                  {
                    name: 'Infobox',
                    content: Object.entries(infobox)
                      .map(([key, value]) => `${key.replace(/_/g, ' ')}: ${value}`)
                      .join('\n'),
                    order: 0,
                  },
                ]
              : [];
            const movie: WikipediaMovie = {
              input: row,
              page,
              infobox,
              sections: [
                ...infoboxSection,
                ...extractedSections.map((section) => ({
                  ...section,
                  order: section.order + infoboxSection.length,
                })),
              ],
            };
            const canonicalMovie = CanonicalMovieParser.parse(movie);
            await publish('chunking', {
              article: page.title,
              sourceUrl: page.sourceUrl,
            });
            const chunks = ChunkGenerator.generate(canonicalMovie);
            if (!chunks.length)
              throw new Error('Wikipedia article contained no meaningful text');
            await publish('embedding', {
              article: page.title,
              sourceUrl: page.sourceUrl,
              chunks: chunks.length,
            });
            await log?.(`Generating ${chunks.length} embeddings for ${page.title}`);
            await publish('persisting', {
              article: page.title,
              sourceUrl: page.sourceUrl,
              chunks: chunks.length,
            });
            await log?.(`Saving chunks and catalog data for ${page.title}`);
            ids.push(await WikipediaPersistenceService.save(canonicalMovie, chunks));
            await publish('completed', {
              article: page.title,
              sourceUrl: page.sourceUrl,
              chunks: chunks.length,
              durationMs: Date.now() - startedAt,
            });
            await log?.(`Completed movie ${page.title}`);
          }
        } catch (error) {
          const message = `Failed row ${row.rowNumber} (${row.title}, ${row.year}): ${error instanceof Error ? error.message : 'Unknown error'}`;
          logger.error({ error, row }, message);
          await log?.(message);
          await publish('failed', {
            reason: error instanceof Error ? error.message : 'Unknown error',
            durationMs: Date.now() - startedAt,
          });
        }
        await progress?.(index + 1, movies.length);
      }
    } finally {
      MediaWikiClient.setLogSink(undefined);
    }

    if (cancelled || interrupted) return { documentIds: ids, cancelled, interrupted };
    if (!ids.length)
      throw new Error(
        'All movies failed ingestion; review the per-movie errors and worker logs',
      );

    const [
      movieCount,
      genreCount,
      personRelationshipCount,
      chunkCount,
      mappedChunkCount,
    ] = await Promise.all([
      prisma.movie.count(),
      prisma.genre.count(),
      prisma.moviePerson.count(),
      prisma.knowledgeChunk.count({ where: { documentId: { in: ids } } }),
      prisma.knowledgeChunk.count({
        where: { documentId: { in: ids }, document: { movieId: { not: null } } },
      }),
    ]);
    const summary = {
      documents: ids.length,
      movieCount,
      genreCount,
      personRelationshipCount,
      chunkCount,
      mappedChunkCount,
    };
    logger.info(summary, 'Wikipedia catalog and vector ingestion synchronized');
    await log?.(`Ingestion summary: ${JSON.stringify(summary)}`);
    if (chunkCount !== mappedChunkCount)
      throw new Error(
        'Catalog synchronization failed: one or more chunks have no movie mapping',
      );

    return { documentIds: ids, cancelled: false, interrupted: false };
  }
}
