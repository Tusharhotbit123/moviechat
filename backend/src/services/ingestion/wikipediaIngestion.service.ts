import { logger } from '@/config/logger';
import { and, count, eq, inArray, isNotNull } from 'drizzle-orm';
import { Genre, KnowledgeChunk, KnowledgeDocument, Movie, MoviePerson } from '@drizzle/schema.js';
import { db } from '@/config';
import { ChunkGenerator } from './chunkGenerator.service.js';
import { CsvManifest } from './csvManifest.js';
import { MediaWikiGateway } from './mediawiki.gateway.js';
import { WikipediaPersistenceService } from './persistence.service.js';
import { WikipediaContentExtractor } from './wikipediaContent.extractor.js';
import { WikidataFactsService } from './wikidataFacts.service.js';
import { WikipediaMovieMapper } from './wikipediaMovie.mapper.js';
import type { ExtractedWikipediaMovie, IngestionCheckpointResult, IngestionEvent, IngestionRunResult, MovieCsvRow } from './types.js';
import { WikipediaResolver } from './wikipediaResolver.service.js';

export class WikipediaIngestionService {

  /** Starts ingesting a movie CSV in the background and returns how many movies it holds; a bad CSV throws a 400. */
  static start(csv: Uint8Array): number {

    const rows = CsvManifest.parse(csv);
    void WikipediaIngestionService.ingest(rows).catch((error: unknown) => logger.error({ error }, 'Ingestion failed'));

    return rows.length;

  }

  static async ingest(
    movies: MovieCsvRow[],
    progress?: (processed: number, total: number) => Promise<void>,
    log?: (message: string) => Promise<void>,
    event?: (value: IngestionEvent) => Promise<void>,
    checkpoint?: () => Promise<IngestionCheckpointResult>,
  ): Promise<IngestionRunResult> {

    MediaWikiGateway.setLogSink(log);
    const ids: string[] = [];
    let cancelled = false;
    try {

      for (const [index, row] of movies.entries()) {

        if (checkpoint) {

          const control = await checkpoint();
          if (control === 'cancel') {

            cancelled = true;
            break;

          }

        }
        const startedAt = Date.now();
        const publish = (stage: IngestionEvent['stage'], details: Partial<IngestionEvent> = {}) =>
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
          const unchanged = await WikipediaPersistenceService.isUnchanged(page.pageId, page.revisionId);
          if (unchanged) {

            ids.push(unchanged);
            await WikipediaPersistenceService.saveExtras(unchanged, page);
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
            const infobox = WikipediaContentExtractor.extractInfobox(page.wikitext);
            const extractedSections = WikipediaContentExtractor.extractSections(page.html);
            const wikidata = await WikidataFactsService.fetch(page.wikidataId);
            const movie: ExtractedWikipediaMovie = {
              input: row,
              page,
              infobox,
              wikidata,
              // Order 0 is the infobox, which the chunk generator builds from `infobox`.
              sections: extractedSections.map((section) => ({
                ...section,
                order: section.order + 1,
              })),
            };
            const wikipediaMovie = WikipediaMovieMapper.map(movie);
            await publish('chunking', {
              article: page.title,
              sourceUrl: page.sourceUrl,
            });
            const chunks = ChunkGenerator.generate(wikipediaMovie);
            if (!chunks.length) throw new Error('Wikipedia article contained no meaningful text');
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
            ids.push(await WikipediaPersistenceService.save(wikipediaMovie, chunks));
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

      MediaWikiGateway.setLogSink(undefined);

    }

    if (cancelled) return { documentIds: ids, cancelled };
    if (!ids.length) throw new Error('All movies failed ingestion; review the per-movie errors in the logs');

    const [[movieRows], [genres], [credits], [chunks], [mapped]] = await Promise.all([
      db.select({ n: count() }).from(Movie),
      db.select({ n: count() }).from(Genre),
      db.select({ n: count() }).from(MoviePerson),
      db.select({ n: count() }).from(KnowledgeChunk).where(inArray(KnowledgeChunk.documentId, ids)),
      db
        .select({ n: count() })
        .from(KnowledgeChunk)
        .innerJoin(KnowledgeDocument, eq(KnowledgeDocument.id, KnowledgeChunk.documentId))
        .where(and(inArray(KnowledgeChunk.documentId, ids), isNotNull(KnowledgeDocument.movieId))),
    ]);
    const counts = [movieRows, genres, credits, chunks, mapped];
    const [movieCount, genreCount, personRelationshipCount, chunkCount, mappedChunkCount] = counts
      .map((row) => row?.n ?? 0);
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
      throw new Error('Catalog synchronization failed: one or more chunks have no movie mapping');

    return { documentIds: ids, cancelled: false };

  }

}
