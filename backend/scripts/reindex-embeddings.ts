import { Prisma } from '@prisma/client';
import { prisma } from '../src/config/database.js';
import { LocalEmbeddingService } from '../src/services/knowledge/embeddings/local-embedding.service.js';
import { embeddingText } from '../src/services/knowledge/wikipedia/chunk-generator.service.js';

type EmbeddingRow = Readonly<{
  id: string;
  content: string;
  metadata: Record<string, unknown>;
}>;

const requestedBatchSize = Number(
  process.argv.find((argument) => argument.startsWith('--batch-size='))?.split('=')[1] ??
    64,
);
const batchSize = Math.min(256, Math.max(1, Math.trunc(requestedBatchSize)));

const updatedMetadata = (metadata: Record<string, unknown>) => ({
  ...metadata,
  embeddingModel: LocalEmbeddingService.fingerprint,
  embeddingDimensions: LocalEmbeddingService.dimensions,
});

const contextHeaderOf = (metadata: unknown): string | undefined => {
  const header = (metadata as Record<string, unknown> | null)?.contextHeader;

  return typeof header === 'string' ? header : undefined;
};

const reindexKnowledgeChunks = async (): Promise<number> => {
  let cursor = '';
  let processed = 0;

  while (true) {
    const rows = await prisma.$queryRaw<EmbeddingRow[]>`
      SELECT id::text, content, metadata
      FROM knowledge_chunks
      WHERE (${cursor} = '' OR id::text > ${cursor})
      ORDER BY id::text
      LIMIT ${batchSize}`;
    if (!rows.length) return processed;

    const embeddings = await LocalEmbeddingService.embed(
      rows.map(({ content, metadata }) =>
        embeddingText(contextHeaderOf(metadata), content),
      ),
    );
    const values = rows.map((row, index) => {
      const vector = `[${embeddings[index]!.join(',')}]`;

      return Prisma.sql`(
        ${row.id}::uuid,
        ${vector}::vector(384),
        ${JSON.stringify(updatedMetadata(row.metadata))}::jsonb
      )`;
    });
    await prisma.$executeRaw`
      UPDATE knowledge_chunks AS chunk
      SET embedding = batch.embedding, metadata = batch.metadata
      FROM (VALUES ${Prisma.join(values)}) AS batch(id, embedding, metadata)
      WHERE chunk.id = batch.id`;

    processed += rows.length;
    cursor = rows.at(-1)!.id;
    console.log(`[embeddings] knowledge chunks: ${processed}`);
  }
};

const reindexMovieEmbeddings = async (): Promise<number> => {
  let cursor = '';
  let processed = 0;

  while (true) {
    const rows = await prisma.$queryRaw<EmbeddingRow[]>`
      SELECT id::text, content, metadata
      FROM movie_embeddings
      WHERE (${cursor} = '' OR id::text > ${cursor})
      ORDER BY id::text
      LIMIT ${batchSize}`;
    if (!rows.length) return processed;

    const embeddings = await LocalEmbeddingService.embed(
      rows.map(({ content }) => content),
    );
    const values = rows.map((row, index) => {
      const vector = `[${embeddings[index]!.join(',')}]`;

      return Prisma.sql`(
        ${row.id}::uuid,
        ${vector}::vector(384),
        ${JSON.stringify(updatedMetadata(row.metadata))}::jsonb
      )`;
    });
    await prisma.$executeRaw`
      UPDATE movie_embeddings AS item
      SET embedding = batch.embedding,
        metadata = batch.metadata,
        updated_at = now()
      FROM (VALUES ${Prisma.join(values)}) AS batch(id, embedding, metadata)
      WHERE item.id = batch.id`;

    processed += rows.length;
    cursor = rows.at(-1)!.id;
    console.log(`[embeddings] movie embeddings: ${processed}`);
  }
};

const main = async (): Promise<void> => {
  await LocalEmbeddingService.validateConfiguration();
  const startedAt = performance.now();
  const knowledgeChunks = await reindexKnowledgeChunks();
  const movieEmbeddings = await reindexMovieEmbeddings();

  await prisma.$executeRaw`
    UPDATE knowledge_documents AS document
    SET metadata = jsonb_set(
      jsonb_set(document.metadata, '{embeddingModel}',
        to_jsonb(${LocalEmbeddingService.fingerprint}::text), true),
      '{embeddingDimensions}', to_jsonb(${LocalEmbeddingService.dimensions}::int), true
    )
    WHERE EXISTS (
      SELECT 1 FROM knowledge_chunks chunk WHERE chunk.document_id = document.id
    )`;
  await prisma.$executeRawUnsafe('REINDEX INDEX knowledge_chunks_embedding_hnsw_idx');
  await prisma.$executeRawUnsafe('REINDEX INDEX movie_embeddings_embedding_hnsw_idx');

  console.log(
    JSON.stringify(
      {
        model: LocalEmbeddingService.model,
        fingerprint: LocalEmbeddingService.fingerprint,
        dimensions: LocalEmbeddingService.dimensions,
        knowledgeChunks,
        movieEmbeddings,
        elapsedMs: performance.now() - startedAt,
      },
      null,
      2,
    ),
  );
};

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
