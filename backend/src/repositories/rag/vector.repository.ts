import { Prisma } from '@prisma/client';
import { prisma } from '@/config';
import type { RetrievedChunk, RetrievalFilter } from '@/interfaces/rag';
import { LocalEmbeddingService } from '@/services/knowledge/embeddings/local-embedding.service.js';

type Range = Readonly<{ gt?: number; gte?: number; lt?: number; lte?: number }>;

const strings = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value])
    .filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
    .map((item) => item.trim().toLocaleLowerCase());

const range = (value: unknown): Range | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value
    : null;

export const buildMovieConstraintFilter = (
  constraints: RetrievalFilter['constraints'] = {},
): Prisma.Sql => {
  const conditions: Prisma.Sql[] = [];
  const year = constraints.year;
  if (typeof year === 'number') conditions.push(Prisma.sql`m.release_year = ${year}`);
  else {
    const bounds = range(year);
    if (typeof bounds?.gt === 'number') conditions.push(Prisma.sql`m.release_year > ${bounds.gt}`);
    if (typeof bounds?.gte === 'number') conditions.push(Prisma.sql`m.release_year >= ${bounds.gte}`);
    if (typeof bounds?.lt === 'number') conditions.push(Prisma.sql`m.release_year < ${bounds.lt}`);
    if (typeof bounds?.lte === 'number') conditions.push(Prisma.sql`m.release_year <= ${bounds.lte}`);
  }

  const runtime = constraints.runtime;
  if (typeof runtime === 'number') conditions.push(Prisma.sql`m.runtime_minutes = ${runtime}`);
  else {
    const bounds = range(runtime);
    if (typeof bounds?.gt === 'number') conditions.push(Prisma.sql`m.runtime_minutes > ${bounds.gt}`);
    if (typeof bounds?.gte === 'number') conditions.push(Prisma.sql`m.runtime_minutes >= ${bounds.gte}`);
    if (typeof bounds?.lt === 'number') conditions.push(Prisma.sql`m.runtime_minutes < ${bounds.lt}`);
    if (typeof bounds?.lte === 'number') conditions.push(Prisma.sql`m.runtime_minutes <= ${bounds.lte}`);
  }

  const genre = strings(constraints.genre);
  if (genre.length)
    conditions.push(Prisma.sql`EXISTS (
      SELECT 1 FROM movie_genres mg JOIN genres g ON g.id = mg.genre_id
      WHERE mg.movie_id = m.id AND lower(g.name) = ANY(${genre}::text[])
    )`);
  const language = strings(constraints.language);
  if (language.length)
    conditions.push(Prisma.sql`lower(m.language) = ANY(${language}::text[])`);
  const director = strings(constraints.director);
  if (director.length)
    conditions.push(Prisma.sql`EXISTS (
      SELECT 1 FROM movie_people mp JOIN people p ON p.id = mp.person_id
      WHERE mp.movie_id = m.id AND mp.role = 'DIRECTOR'::"MoviePersonRole"
        AND lower(p.name) = ANY(${director}::text[])
    )`);
  const actor = strings(constraints.actor);
  if (actor.length)
    conditions.push(Prisma.sql`EXISTS (
      SELECT 1 FROM movie_people mp JOIN people p ON p.id = mp.person_id
      WHERE mp.movie_id = m.id AND mp.role = 'ACTOR'::"MoviePersonRole"
        AND lower(p.name) = ANY(${actor}::text[])
    )`);
  const collection = strings(constraints.collection ?? constraints.franchise)
    .map((item) => `%${item}%`);
  if (collection.length)
    conditions.push(
      Prisma.sql`lower(COALESCE(m.collection, '')) LIKE ANY(${collection}::text[])`,
    );

  const rating = constraints.rating;
  const ratingValue = Prisma.sql`COALESCE(NULLIF(d.metadata->>'voteAverage', '')::double precision, NULLIF(d.metadata->>'vote_average', '')::double precision)`;
  if (typeof rating === 'number') conditions.push(Prisma.sql`${ratingValue} = ${rating}`);
  else {
    const bounds = range(rating);
    if (typeof bounds?.gt === 'number') conditions.push(Prisma.sql`${ratingValue} > ${bounds.gt}`);
    if (typeof bounds?.gte === 'number') conditions.push(Prisma.sql`${ratingValue} >= ${bounds.gte}`);
    if (typeof bounds?.lt === 'number') conditions.push(Prisma.sql`${ratingValue} < ${bounds.lt}`);
    if (typeof bounds?.lte === 'number') conditions.push(Prisma.sql`${ratingValue} <= ${bounds.lte}`);
  }

  return conditions.length
    ? Prisma.sql`AND ${Prisma.join(conditions, ' AND ')}`
    : Prisma.empty;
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
    const constraintFilter = buildMovieConstraintFilter(filter?.constraints);

    return prisma.$queryRaw<RetrievedChunk[]>`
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
        ${constraintFilter}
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
    const constraintFilter = buildMovieConstraintFilter(filter?.constraints);

    return prisma.$queryRaw<RetrievedChunk[]>`
      SELECT c.id, c.document_id AS "documentId", d.movie_id AS "movieId",
        d.title, c.content,
        COALESCE(c.metadata->>'sourceUrl', d.source_uri) AS "sourceUri", c.metadata,
        ts_rank_cd(c.search_vector, plainto_tsquery('english', ${query}))::float AS score
      FROM knowledge_chunks c JOIN knowledge_documents d ON d.id = c.document_id
      LEFT JOIN movies m ON m.id = d.movie_id
      WHERE d.status = 'READY'::"DocumentStatus"
        AND c.search_vector @@ plainto_tsquery('english', ${query})
        AND (${sourceTypes}::text[] = '{}'::text[] OR d.source_type = ANY(${sourceTypes}::text[]))
        AND (${movieIds}::uuid[] = '{}'::uuid[] OR d.movie_id = ANY(${movieIds}::uuid[]))
        AND (${sections}::text[] = '{}'::text[] OR c.metadata->>'section' = ANY(${sections}::text[]))
        ${constraintFilter}
      ORDER BY score DESC LIMIT ${topK}`;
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
    const constraintFilter = buildMovieConstraintFilter(filter?.constraints);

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
        ${constraintFilter}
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
    const embeddingModel = LocalEmbeddingService.fingerprint;
    const constraintFilter = buildMovieConstraintFilter(filter?.constraints);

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
      LEFT JOIN movies m ON m.id = d.movie_id
      WHERE d.status = 'READY'::"DocumentStatus"
        AND c.metadata->>'embeddingModel' = ${embeddingModel}
        AND (${sourceTypes}::text[] = '{}'::text[] OR d.source_type = ANY(${sourceTypes}::text[]))
        AND (${movieIds}::uuid[] = '{}'::uuid[] OR d.movie_id = ANY(${movieIds}::uuid[]))
        AND (${sections}::text[] = '{}'::text[] OR c.metadata->>'section' = ANY(${sections}::text[]))
        ${constraintFilter}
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
