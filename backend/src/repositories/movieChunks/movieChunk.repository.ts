import { and, cosineDistance, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/config';
import { KnowledgeChunk, KnowledgeDocument } from '@drizzle/schema.js';
import { LocalEmbeddingService } from '@/services/ingestion/localEmbedding.service.js';

export type MovieChunk = Readonly<{
  id: string;
  documentId: string;
  movieId?: string | null;
  title: string;
  content: string;
  sourceUri: string;
  score: number;
  metadata: Record<string, unknown>;
}>;

type Rows = MovieChunk[];

export class MovieChunkRepository {

  // HNSW candidate list size: pgvector's default 40 missed exact nearest neighbours at limit 24.
  private static readonly EF_SEARCH = 200;

  static async searchByEmbedding(embedding: number[], limit: number, movieId?: string): Promise<MovieChunk[]> {

    const distance = cosineDistance(sql`${KnowledgeChunk}.embedding`, embedding);

    const rows = await db.transaction(async (transaction) => {

      await transaction.execute(sql`SET LOCAL hnsw.iterative_scan = relaxed_order`);
      await transaction.execute(sql.raw(`SET LOCAL hnsw.ef_search = ${MovieChunkRepository.EF_SEARCH}`));

      return transaction
        .select({
          id: KnowledgeChunk.id,
          documentId: KnowledgeChunk.documentId,
          movieId: KnowledgeDocument.movieId,
          title: KnowledgeDocument.title,
          content: KnowledgeChunk.content,
          sourceUri: sql<string>`coalesce(${KnowledgeChunk.metadata}->>'sourceUrl', ${KnowledgeDocument.sourceUri})`,
          metadata: KnowledgeChunk.metadata,
          score: sql<number>`1 - (${distance})`,
        })
        .from(KnowledgeChunk)
        .innerJoin(KnowledgeDocument, eq(KnowledgeDocument.id, KnowledgeChunk.documentId))
        .where(and(
          eq(KnowledgeDocument.status, 'READY'),
          sql`${KnowledgeChunk.metadata}->>'embeddingModel' = ${LocalEmbeddingService.fingerprint}`,
          movieId ? eq(KnowledgeDocument.movieId, movieId) : undefined,
        ))
        .orderBy(distance)
        .limit(limit);

    });

    return rows.sort((left, right) => right.score - left.score);

  }

  static async searchByKeywords(embedding: number[], words: string[], limit: number, movieId?: string): Promise<Rows> {

    const tsQuery = sql`to_tsquery('english', ${words.join(' | ')})`;
    const keywordRank = sql`ts_rank_cd(${KnowledgeChunk.searchVector}, ${tsQuery})`;
    const distance = cosineDistance(sql`${KnowledgeChunk}.embedding`, embedding);

    const rows = await db
      .select({
        id: KnowledgeChunk.id,
        documentId: KnowledgeChunk.documentId,
        movieId: KnowledgeDocument.movieId,
        title: KnowledgeDocument.title,
        content: KnowledgeChunk.content,
        sourceUri: sql<string>`coalesce(${KnowledgeChunk.metadata}->>'sourceUrl', ${KnowledgeDocument.sourceUri})`,
        metadata: KnowledgeChunk.metadata,
        score: sql<number>`1 - (${distance})`,
      })
      .from(KnowledgeChunk)
      .innerJoin(KnowledgeDocument, eq(KnowledgeDocument.id, KnowledgeChunk.documentId))
      .where(and(
        eq(KnowledgeDocument.status, 'READY'),
        sql`${KnowledgeChunk.metadata}->>'embeddingModel' = ${LocalEmbeddingService.fingerprint}`,
        sql`${KnowledgeChunk.searchVector} @@ ${tsQuery}`,
        movieId ? eq(KnowledgeDocument.movieId, movieId) : undefined,
      ))
      .orderBy(sql`${keywordRank} desc`)
      .limit(limit);

    return rows;

  }

  static async listByMovie(movieId: string, limit: number, sections: string[] = []): Promise<MovieChunk[]> {

    return db
      .select({
        id: KnowledgeChunk.id,
        documentId: KnowledgeChunk.documentId,
        movieId: KnowledgeDocument.movieId,
        title: KnowledgeDocument.title,
        content: KnowledgeChunk.content,
        sourceUri: sql<string>`coalesce(${KnowledgeChunk.metadata}->>'sourceUrl', ${KnowledgeDocument.sourceUri})`,
        metadata: KnowledgeChunk.metadata,
        score: sql<number>`0`,
      })
      .from(KnowledgeChunk)
      .innerJoin(KnowledgeDocument, eq(KnowledgeDocument.id, KnowledgeChunk.documentId))
      .where(and(
        eq(KnowledgeDocument.status, 'READY'),
        eq(KnowledgeDocument.movieId, movieId),
        sections.length ? inArray(sql`${KnowledgeChunk.metadata}->>'section'`, sections) : undefined,
      ))
      .orderBy(KnowledgeChunk.chunkIndex)
      .limit(limit);

  }

}
