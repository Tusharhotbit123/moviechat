import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/config';
import { CatalogWriterRepository } from '@/repositories/movie-metadata';
import { LocalEmbeddingService } from '@/services/knowledge/embeddings/local-embedding.service.js';
import { embeddingText } from './chunk-generator.service.js';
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
        embeddingText(
          typeof chunk.metadata.contextHeader === 'string' ? chunk.metadata.contextHeader : undefined,
          chunk.content,
        )),
    );

    return prisma.$transaction(async (transaction) => {

      const movieId = await CatalogWriterRepository.upsert(movie, transaction);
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

}
