import { prisma } from '@/config';
import type { RetrievedChunk, RetrievalFilter } from '@/interfaces/rag';
import { LocalEmbeddingService } from '@/services/embeddings';

export class VectorRepository {
  static async hybridSearch(
    embedding: number[],
    query: string,
    topK: number,
    filter?: RetrievalFilter,
  ): Promise<RetrievedChunk[]> {
    const vector = `[${embedding.join(',')}]`;
    const sourceTypes = filter?.sourceTypes ?? [];
    const tmdbId = filter?.tmdbId ? String(filter.tmdbId) : null;
    const embeddingModel = LocalEmbeddingService.model;

    return prisma.$queryRaw<RetrievedChunk[]>`
      SELECT c.id, c.document_id AS "documentId", d.title, c.content, d.source_uri AS "sourceUri", c.metadata,
        (0.75 * (1 - (c.embedding <=> ${vector}::vector)) + 0.25 * ts_rank_cd(c.search_vector, plainto_tsquery('english', ${query})))::float AS score
      FROM knowledge_chunks c JOIN knowledge_documents d ON d.id = c.document_id
      WHERE d.status = 'READY'::"DocumentStatus"
        AND c.metadata->>'embeddingModel' = ${embeddingModel}
        AND (${sourceTypes}::text[] = '{}'::text[] OR d.source_type = ANY(${sourceTypes}::text[]))
        AND (${tmdbId}::text IS NULL OR c.metadata->>'tmdbId' = ${tmdbId}::text)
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
  ): Promise<void> {
    await prisma.$transaction(async (tx) => {
      await tx.knowledgeChunk.deleteMany({ where: { documentId } });
      for (const [index, chunk] of chunks.entries()) {
        const vector = `[${chunk.embedding.join(',')}]`;
        await tx.$executeRaw`INSERT INTO knowledge_chunks (id, document_id, chunk_index, content, token_count, metadata, embedding, created_at) VALUES (gen_random_uuid(), ${documentId}::uuid, ${index}, ${chunk.content}, ${chunk.tokenCount}, ${JSON.stringify(chunk.metadata)}::jsonb, ${vector}::vector, now())`;
      }
    });
  }
}
