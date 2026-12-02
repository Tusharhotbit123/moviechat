import { createHash } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { Award, Genre, KnowledgeChunk, KnowledgeDocument, Movie, MovieAlias, MovieAward, MovieGenre, MoviePerson, Person } from '@drizzle/schema.js';
import { db, type Transaction } from '@/config';
import { ChunkGenerator } from './chunkGenerator.service.js';
import { LocalEmbeddingService } from './localEmbedding.service.js';
import type { WikipediaChunk, WikipediaMovie, WikipediaPage } from './types.js';
import { WikipediaMovieMapper } from './wikipediaMovie.mapper.js';

/** Writes one ingested movie: catalog rows, its knowledge document and its embedded chunks, in one transaction. */
export class WikipediaPersistenceService {

  /** The stored document id when this exact page revision is already stored with the current embedding model and mapping. */
  static async isUnchanged(pageId: number, revisionId: number): Promise<string | null> {

    const [document] = await db
      .select({
        id: KnowledgeDocument.id,
        status: KnowledgeDocument.status,
        metadata: KnowledgeDocument.metadata,
        movieId: KnowledgeDocument.movieId,
      })
      .from(KnowledgeDocument)
      .where(and(eq(KnowledgeDocument.sourceType, 'wikipedia'), eq(KnowledgeDocument.sourceUri, `wikipedia:${pageId}`)));
    const metadata = document?.metadata as Record<string, unknown> | undefined;

    return document?.status === 'READY'
      && document.movieId
      && metadata?.revisionId === revisionId
      && metadata.embeddingModel === LocalEmbeddingService.fingerprint
      && metadata.mapperVersion === WikipediaMovieMapper.version
      ? document.id
      : null;

  }

  static async save(movie: WikipediaMovie, chunks: WikipediaChunk[]): Promise<string> {

    const { fingerprint: embeddingModel, dimensions: embeddingDimensions } = LocalEmbeddingService;
    const embedding = { embeddingModel, embeddingDimensions };
    const metadata = {
      movieTitle: movie.title,
      movieYear: movie.releaseYear,
      imdbId: movie.imdbId,
      canonicalTitle: movie.title,
      sourceUrl: movie.wikipediaUrl,
      pageId: movie.pageId,
      revisionId: movie.revisionId,
      infobox: movie.infobox,
      mapperVersion: WikipediaMovieMapper.version,
      ...embedding,
    };
    const contentHash = createHash('sha256').update(chunks.map((chunk) => chunk.content).join('\n')).digest('hex');
    const vectors = await LocalEmbeddingService.embed(chunks.map((chunk) =>
      ChunkGenerator.embeddingText(typeof chunk.metadata.contextHeader === 'string' ? chunk.metadata.contextHeader : undefined, chunk.content)));

    return db.transaction(async (transaction) => {

      const movieId = await WikipediaPersistenceService.saveMovie(movie, transaction);
      const document = { movieId, title: movie.title, contentHash, metadata, status: 'PROCESSING' as const, error: null };
      const [stored] = await transaction
        .insert(KnowledgeDocument)
        .values({ sourceType: 'wikipedia', sourceUri: `wikipedia:${movie.pageId}`, externalId: String(movie.pageId), ...document })
        .onConflictDoUpdate({
          target: [KnowledgeDocument.sourceType, KnowledgeDocument.sourceUri],
          set: { ...document, updatedAt: new Date() },
        })
        .returning({ id: KnowledgeDocument.id });
      const documentId = stored!.id;
      await transaction.delete(KnowledgeChunk).where(eq(KnowledgeChunk.documentId, documentId));
      if (chunks.length)
        await transaction.insert(KnowledgeChunk).values(chunks.map((chunk, index) => ({
          documentId,
          chunkIndex: index,
          content: chunk.content,
          tokenCount: Math.ceil(chunk.content.length / 4),
          metadata: { ...chunk.metadata, movieId, ...embedding },
          embedding: vectors[index]!,
        })));
      await transaction.update(KnowledgeDocument).set({ status: 'READY' }).where(eq(KnowledgeDocument.id, documentId));

      return documentId;

    });

  }

  /** For an unchanged page: refreshes only its movie's aliases and series. */
  static async saveExtras(documentId: string, page: Pick<WikipediaPage, 'aliases' | 'series'>): Promise<void> {

    const byId = eq(KnowledgeDocument.id, documentId);
    const [document] = await db.select({ movieId: KnowledgeDocument.movieId }).from(KnowledgeDocument).where(byId);
    const movieId = document?.movieId;
    if (!movieId) return;
    await db.transaction(async (transaction) => {

      const series = { collection: page.series, updatedAt: new Date() };
      if (page.series) await transaction.update(Movie).set(series).where(eq(Movie.id, movieId));
      await WikipediaPersistenceService.saveAliases(movieId, page.aliases, transaction);

    });

  }

  private static async saveAliases(movieId: string, aliases: string[], transaction: Transaction): Promise<void> {

    await transaction.delete(MovieAlias).where(eq(MovieAlias.movieId, movieId));
    if (aliases.length)
      await transaction
        .insert(MovieAlias)
        .values(aliases.map((alias) => ({ movieId, alias: alias.slice(0, 500) })))
        .onConflictDoNothing();

  }

  /** Writes one ingested movie and its genres, people and awards (inside the caller's transaction). */
  static async saveMovie(movie: WikipediaMovie, transaction: Transaction): Promise<string> {

    const fields = {
      title: movie.title,
      originalTitle: movie.originalTitle,
      overview: movie.overview,
      releaseDate: movie.releaseDate,
      releaseYear: movie.releaseYear,
      runtimeMinutes: movie.runtimeMinutes,
      language: movie.language,
      country: movie.country,
      certification: movie.certification,
      collection: movie.collection,
      budget: movie.budget,
      boxOffice: movie.boxOffice,
      companies: movie.companies,
      subjects: movie.subjects,
      wikidataId: movie.wikidataId,
    };
    const [stored] = await transaction
      .insert(Movie)
      .values({ ...fields, wikipediaUrl: movie.wikipediaUrl })
      .onConflictDoUpdate({ target: Movie.wikipediaUrl, set: { ...fields, updatedAt: new Date() } })
      .returning({ id: Movie.id });
    const movieId = stored!.id;
    // One transaction is one connection, so its queries must run one at a time.
    await transaction.delete(MovieGenre).where(eq(MovieGenre.movieId, movieId));
    await transaction.delete(MoviePerson).where(eq(MoviePerson.movieId, movieId));
    await transaction.delete(MovieAward).where(eq(MovieAward.movieId, movieId));
    await WikipediaPersistenceService.saveAliases(movieId, movie.aliases, transaction);
    for (const name of movie.genres) {

      const [genre] = await transaction.insert(Genre).values({ name }).onConflictDoUpdate({ target: Genre.name, set: { name: sql`excluded.name` } }).returning({ id: Genre.id });
      await transaction.insert(MovieGenre).values({ movieId, genreId: genre!.id });

    }

    for (const { name, role } of movie.people) {

      // Matched on the accent-free key, so a spelling variant reuses the existing person (and keeps its spelling).
      const nameKey = sql`lower(regexp_replace(trim(unaccent(${name})), '\\s+', ' ', 'g'))`;
      const [person] = await transaction.insert(Person).values({ name, nameKey }).onConflictDoUpdate({ target: Person.nameKey, set: { nameKey: sql`excluded.name_key` } }).returning({ id: Person.id });
      await transaction.insert(MoviePerson).values({ movieId, personId: person!.id, role }).onConflictDoNothing();

    }

    for (const { name, category, won } of movie.awards) {

      const [award] = await transaction.insert(Award).values({ name }).onConflictDoUpdate({ target: Award.name, set: { name: sql`excluded.name` } }).returning({ id: Award.id });
      await transaction.insert(MovieAward).values({ movieId, awardId: award!.id, category, won });

    }

    return movieId;

  }

}
