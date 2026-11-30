import { Prisma } from '@prisma/client';
import { prisma } from '@/config';
import type {
  RetrievedChunk,
  RetrievalFilter,
} from '@/repositories/rag/retrieval.types.js';
import { LocalEmbeddingService } from '@/services/knowledge/embeddings/local-embedding.service.js';

const INSERT_BATCH_SIZE = 100;

/**
 * Runs a nearest-neighbour query with settings that keep it fast:
 * - force_custom_plan: Prisma prepares statements, and after five runs
 *   Postgres switched to a generic plan that took ~1.2 s instead of ~0.2 s.
 * - hnsw.iterative_scan: keeps scanning the HNSW index until enough rows pass
 *   the filters (e.g. one movie's chunks) instead of returning too few.
 * Rows come back in approximate order, so they are re-sorted by score.
 */
const vectorQuery = async (
  query: Prisma.PrismaPromise<RetrievedChunk[]>,
): Promise<RetrievedChunk[]> => {
  const [, , rows] = await prisma.$transaction([
    prisma.$executeRaw`SET LOCAL plan_cache_mode = force_custom_plan`,
    prisma.$executeRaw`SET LOCAL hnsw.iterative_scan = relaxed_order`,
    query,
  ]);

  return [...rows].sort((left, right) => right.score - left.score);
};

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
    const embeddingModel = LocalEmbeddingService.fingerprint;

    return vectorQuery(prisma.$queryRaw<RetrievedChunk[]>`
      SELECT c.id, c.document_id AS "documentId", d.movie_id AS "movieId",
        d.title, c.content,
        COALESCE(c.metadata->>'sourceUrl', d.source_uri) AS "sourceUri", c.metadata,
        COALESCE(1 - (c.embedding <=> ${vector}::vector), 0)::float AS score
      FROM knowledge_chunks c JOIN knowledge_documents d ON d.id = c.document_id
      LEFT JOIN movies m ON m.id = d.movie_id
      WHERE d.status = 'READY'::"DocumentStatus"
        AND c.metadata->>'embeddingModel' = ${embeddingModel}
        AND (${sourceTypes}::text[] = '{}'::text[] OR d.source_type = ANY(${sourceTypes}::text[]))
        AND (${movieIds}::uuid[] = '{}'::uuid[] OR d.movie_id = ANY(${movieIds}::uuid[]))
        AND (${sections}::text[] = '{}'::text[] OR c.metadata->>'section' = ANY(${sections}::text[]))
      ORDER BY c.embedding <=> ${vector}::vector LIMIT ${topK}`);
  }

  static async exactEntitySearch(
    entities: string[],
    topK: number,
    filter?: RetrievalFilter,
  ): Promise<RetrievedChunk[]> {
    if (!entities.length) return [];
    const sourceTypes = filter?.sourceTypes ?? [];
    const movieIds = filter?.movieIds ?? [];
    const sections = filter?.sections ?? [];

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
        AND (${sourceTypes}::text[] = '{}'::text[] OR d.source_type = ANY(${sourceTypes}::text[]))
        AND (${movieIds}::uuid[] = '{}'::uuid[] OR d.movie_id = ANY(${movieIds}::uuid[]))
        AND (${sections}::text[] = '{}'::text[] OR c.metadata->>'section' = ANY(${sections}::text[]))
      ORDER BY c.chunk_index ASC LIMIT ${topK}`;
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
      // One multi-row INSERT per batch instead of one round trip per chunk.
      for (let offset = 0; offset < chunks.length; offset += INSERT_BATCH_SIZE) {
        const rows = chunks.slice(offset, offset + INSERT_BATCH_SIZE).map(
          (chunk, index) => Prisma.sql`(
            gen_random_uuid(), ${documentId}::uuid, ${offset + index}, ${chunk.content},
            ${chunk.tokenCount}, ${JSON.stringify(chunk.metadata)}::jsonb,
            ${`[${chunk.embedding.join(',')}]`}::vector, now()
          )`,
        );
        await tx.$executeRaw`INSERT INTO knowledge_chunks
          (id, document_id, chunk_index, content, token_count, metadata, embedding, created_at)
          VALUES ${Prisma.join(rows)}`;
      }
    };
    if (transaction) await replace(transaction);
    else await prisma.$transaction(replace);
  }
}
