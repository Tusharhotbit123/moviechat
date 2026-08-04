import type { Prisma } from '@prisma/client';
import { prisma } from '@/config';
import type { RetrievedChunk, RetrievalFilter } from '@/interfaces/rag';
import { LocalEmbeddingService } from '@/services/embeddings/local-embedding.service.js';

export class VectorRepository {
  static async semanticSearch(
    embedding: number[],
    topK: number,
    filter?: RetrievalFilter,
  ): Promise<RetrievedChunk[]> {
    const vector = `[${embedding.join(',')}]`;
    const sourceTypes = filter?.sourceTypes ?? [];
    const movieIds = filter?.movieIds ?? [];
    const sections = filter?.sections ?? [];
    const embeddingModel = LocalEmbeddingService.model;

    return prisma.$queryRaw<RetrievedChunk[]>`
      SELECT c.id, c.document_id AS "documentId", d.movie_id AS "movieId",
        d.title, c.content,
        COALESCE(c.metadata->>'sourceUrl', d.source_uri) AS "sourceUri", c.metadata,
        COALESCE(1 - (c.embedding <=> ${vector}::vector), 0)::float AS score
      FROM knowledge_chunks c JOIN knowledge_documents d ON d.id = c.document_id
      WHERE d.status = 'READY'::"DocumentStatus"
        AND c.metadata->>'embeddingModel' = ${embeddingModel}
        AND (${sourceTypes}::text[] = '{}'::text[] OR d.source_type = ANY(${sourceTypes}::text[]))
        AND (${movieIds}::uuid[] = '{}'::uuid[] OR d.movie_id = ANY(${movieIds}::uuid[]))
        AND (${sections}::text[] = '{}'::text[] OR c.metadata->>'section' = ANY(${sections}::text[]))
      ORDER BY score DESC LIMIT ${topK}`;
  }

  static async keywordSearch(
    query: string,
    topK: number,
    filter?: RetrievalFilter,
  ): Promise<RetrievedChunk[]> {
    const sourceTypes = filter?.sourceTypes ?? [];
    const movieIds = filter?.movieIds ?? [];
    const sections = filter?.sections ?? [];

    return prisma.$queryRaw<RetrievedChunk[]>`
      SELECT c.id, c.document_id AS "documentId", d.movie_id AS "movieId",
        d.title, c.content,
        COALESCE(c.metadata->>'sourceUrl', d.source_uri) AS "sourceUri", c.metadata,
        ts_rank_cd(c.search_vector, plainto_tsquery('english', ${query}))::float AS score
      FROM knowledge_chunks c JOIN knowledge_documents d ON d.id = c.document_id
      WHERE d.status = 'READY'::"DocumentStatus"
        AND c.search_vector @@ plainto_tsquery('english', ${query})
        AND (${sourceTypes}::text[] = '{}'::text[] OR d.source_type = ANY(${sourceTypes}::text[]))
        AND (${movieIds}::uuid[] = '{}'::uuid[] OR d.movie_id = ANY(${movieIds}::uuid[]))
        AND (${sections}::text[] = '{}'::text[] OR c.metadata->>'section' = ANY(${sections}::text[]))
      ORDER BY score DESC LIMIT ${topK}`;
  }

  static async exactEntitySearch(
    entities: string[],
    topK: number,
  ): Promise<RetrievedChunk[]> {
    if (!entities.length) return [];

    return prisma.$queryRaw<RetrievedChunk[]>`
      SELECT c.id, c.document_id AS "documentId", d.movie_id AS "movieId",
        d.title, c.content,
        COALESCE(c.metadata->>'sourceUrl', d.source_uri) AS "sourceUri", c.metadata,
        1::float AS score
      FROM knowledge_chunks c
      JOIN knowledge_documents d ON d.id = c.document_id
      JOIN movies m ON m.id = d.movie_id
      WHERE d.status = 'READY'::"DocumentStatus"
        AND m.title ILIKE ANY(${entities}::text[])
      ORDER BY c.chunk_index ASC LIMIT ${topK}`;
  }

  static async hybridSearch(
    embedding: number[],
    query: string,
    topK: number,
    filter?: RetrievalFilter,
  ): Promise<RetrievedChunk[]> {
    const vector = `[${embedding.join(',')}]`;
    const sourceTypes = filter?.sourceTypes ?? [];
    const movieIds = filter?.movieIds ?? [];
    const sections = filter?.sections ?? [];
    const embeddingModel = LocalEmbeddingService.model;

    return prisma.$queryRaw<RetrievedChunk[]>`
      SELECT c.id, c.document_id AS "documentId", d.movie_id AS "movieId",
        d.title, c.content, COALESCE(c.metadata->>'sourceUrl', d.source_uri) AS "sourceUri", c.metadata,
        (
          0.75 * COALESCE(1 - (c.embedding <=> ${vector}::vector), 0)
          + 0.25 * COALESCE(
            ts_rank_cd(c.search_vector, plainto_tsquery('english', ${query})),
            0
          )
        )::float AS score
      FROM knowledge_chunks c JOIN knowledge_documents d ON d.id = c.document_id
      WHERE d.status = 'READY'::"DocumentStatus"
        AND c.metadata->>'embeddingModel' = ${embeddingModel}
        AND (${sourceTypes}::text[] = '{}'::text[] OR d.source_type = ANY(${sourceTypes}::text[]))
        AND (${movieIds}::uuid[] = '{}'::uuid[] OR d.movie_id = ANY(${movieIds}::uuid[]))
        AND (${sections}::text[] = '{}'::text[] OR c.metadata->>'section' = ANY(${sections}::text[]))
      ORDER BY score DESC LIMIT ${topK}`;
  }

  static async replaceChunks(
    documentId: string,
    chunks: Array<{
      content: string;
      tokenCount: number;
      metadata: object;
      embedding: number[];
    }>,
    transaction?: Prisma.TransactionClient,
  ): Promise<void> {
    const replace = async (tx: Prisma.TransactionClient) => {
      await tx.knowledgeChunk.deleteMany({ where: { documentId } });
      for (const [index, chunk] of chunks.entries()) {
        const vector = `[${chunk.embedding.join(',')}]`;
        await tx.$executeRaw`INSERT INTO knowledge_chunks (id, document_id, chunk_index, content, token_count, metadata, embedding, created_at) VALUES (gen_random_uuid(), ${documentId}::uuid, ${index}, ${chunk.content}, ${chunk.tokenCount}, ${JSON.stringify(chunk.metadata)}::jsonb, ${vector}::vector, now())`;
      }
    };
    if (transaction) await replace(transaction);
    else await prisma.$transaction(replace);
  }
}
