import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/config';
import { LocalEmbeddingService } from './local-embedding.service.js';
import { ChunkGenerator } from './chunk-generator.service.js';
import type { WikipediaChunk, WikipediaMovie } from './types.js';

export class WikipediaPersistenceService {

  static async isUnchanged(pageId: number, revisionId: number): Promise<string | null> {

    const document = await prisma.knowledgeDocument.findUnique({
      where: {
        sourceType_sourceUri: {
          sourceType: 'wikipedia',
          sourceUri: `wikipedia:${pageId}`,
        },
      },
      select: { id: true, status: true, metadata: true, movieId: true },
    });
    const metadata = document?.metadata as Record<string, unknown> | undefined;

    return document?.status === 'READY'
      && document.movieId
      && metadata?.revisionId === revisionId
      && metadata?.embeddingModel === LocalEmbeddingService.fingerprint
      ? document.id
      : null;

  }

  static async save(movie: WikipediaMovie, chunks: WikipediaChunk[]): Promise<string> {

    const metadata = {
      movieTitle: movie.title,
      movieYear: movie.releaseYear,
      imdbId: movie.imdbId,
      canonicalTitle: movie.title,
      sourceUrl: movie.wikipediaUrl,
      pageId: movie.pageId,
      revisionId: movie.revisionId,
      infobox: movie.infobox,
      embeddingModel: LocalEmbeddingService.fingerprint,
      embeddingDimensions: LocalEmbeddingService.dimensions,
    };
    const contentHash = createHash('sha256')
      .update(chunks.map((chunk) => chunk.content).join('\n'))
      .digest('hex');
    const embeddings = await LocalEmbeddingService.embed(
      chunks.map((chunk) =>
        ChunkGenerator.embeddingText(
          typeof chunk.metadata.contextHeader === 'string' ? chunk.metadata.contextHeader : undefined,
          chunk.content,
        )),
    );

    return prisma.$transaction(async (transaction) => {

      const movieId = await WikipediaPersistenceService.saveMovie(movie, transaction);
      const document = await transaction.knowledgeDocument.upsert({
        where: {
          sourceType_sourceUri: {
            sourceType: 'wikipedia',
            sourceUri: `wikipedia:${movie.pageId}`,
          },
        },
        create: {
          sourceType: 'wikipedia',
          sourceUri: `wikipedia:${movie.pageId}`,
          externalId: String(movie.pageId),
          movieId,
          title: movie.title,
          contentHash,
          metadata,
          status: 'PROCESSING',
        },
        update: {
          movieId,
          title: movie.title,
          contentHash,
          metadata,
          status: 'PROCESSING',
          error: null,
        },
      });
      await transaction.knowledgeChunk.deleteMany({ where: { documentId: document.id } });
      if (chunks.length) {

        const rows = chunks.map((chunk, index) => Prisma.sql`(
          gen_random_uuid(), ${document.id}::uuid, ${index}, ${chunk.content},
          ${Math.ceil(chunk.content.length / 4)},
          ${JSON.stringify({ ...chunk.metadata, movieId, embeddingModel: LocalEmbeddingService.fingerprint, embeddingDimensions: LocalEmbeddingService.dimensions })}::jsonb,
          ${`[${embeddings[index]!.join(',')}]`}::vector, now()
        )`);
        await transaction.$executeRaw`
          INSERT INTO knowledge_chunks
            (id, document_id, chunk_index, content, token_count, metadata, embedding, created_at)
          VALUES ${Prisma.join(rows)}`;

      }
      await transaction.knowledgeDocument.update({
        where: { id: document.id },
        data: { status: 'READY' },
      });

      return document.id;

    });

  }

  /** Writes one ingested movie and its genres, people and awards (inside the caller's transaction). */
  static async saveMovie(movie: WikipediaMovie, transaction: Prisma.TransactionClient): Promise<string> {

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
    };
    const stored = await transaction.movie.upsert({
      where: { wikipediaUrl: movie.wikipediaUrl },
      create: { ...fields, wikipediaUrl: movie.wikipediaUrl },
      update: fields,
    });
    await Promise.all([
      transaction.movieGenre.deleteMany({ where: { movieId: stored.id } }),
      transaction.moviePerson.deleteMany({ where: { movieId: stored.id } }),
      transaction.movieAward.deleteMany({ where: { movieId: stored.id } }),
    ]);
    for (const name of movie.genres) {

      const genre = await transaction.genre.upsert({ where: { name }, create: { name }, update: {} });
      await transaction.movieGenre.create({ data: { movieId: stored.id, genreId: genre.id } });

    }

    for (const { name, role } of movie.people) {

      const person = await transaction.person.upsert({ where: { name }, create: { name }, update: {} });
      await transaction.moviePerson.create({ data: { movieId: stored.id, personId: person.id, role } });

    }

    for (const { name, category, won } of movie.awards) {

      const award = await transaction.award.upsert({ where: { name }, create: { name }, update: {} });
      await transaction.movieAward.create({ data: { movieId: stored.id, awardId: award.id, category, won } });

    }

    return stored.id;

  }

}
