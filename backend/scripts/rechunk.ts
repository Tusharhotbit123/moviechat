/**
 * Rebuilds knowledge chunks in the current chunk format without re-fetching
 * Wikipedia. Each section's text is reconstructed from its existing chunks
 * (joined in order), re-chunked, re-embedded and replaced in one transaction
 * per document.
 *
 * Idempotent: documents already embedded with the current fingerprint are
 * skipped, so their overlapping chunks are never joined twice.
 *
 *   pnpm rechunk [--limit=N] [--dry-run]
 */
import { performance } from 'node:perf_hooks';
import { prisma } from '../src/config/database.js';
import { redis } from '../src/config/redis.js';
import { VectorRepository } from '../src/repositories/rag/vector.repository.js';
import { LocalEmbeddingService } from '../src/services/knowledge/embeddings/local-embedding.service.js';
import {
  ChunkGenerator,
  type ChunkSource,
  embeddingText,
  joinChunks,
} from '../src/services/knowledge/wikipedia/chunk-generator.service.js';

const argument = (name: string): string | undefined =>
  process.argv.find((value) => value.startsWith(`--${name}=`))?.split('=')[1];
const limit = Number(argument('limit') ?? Number.POSITIVE_INFINITY);
const dryRun = process.argv.includes('--dry-run');
const EMBED_BATCH = 32;

type ChunkRow = { content: string; metadata: Record<string, unknown> | null };

const text = (value: unknown): string | null =>
  typeof value === 'string' ? value : null;
const number = (value: unknown): number | null =>
  typeof value === 'number' ? value : null;

/** Groups a document's chunks back into ordered sections, removing the sentence each chunk repeats from the previous one. */
const sectionsOf = (rows: readonly ChunkRow[]): ChunkSource['sections'] => {
  const sections = new Map<string, { name: string; order: number; parts: string[] }>();
  for (const row of rows) {
    const name = text(row.metadata?.section) ?? 'Lead';
    const order = number(row.metadata?.sectionOrder) ?? sections.size;
    const key = `${order}:${name}`;
    const section = sections.get(key) ?? { name, order, parts: [] };
    section.parts.push(row.content);
    sections.set(key, section);
  }

  return [...sections.values()]
    .sort((left, right) => left.order - right.order)
    .map(({ name, order, parts }) => ({ name, order, content: joinChunks(parts) }));
};

const main = async (): Promise<void> => {
  await LocalEmbeddingService.validateConfiguration();
  const fingerprint = LocalEmbeddingService.fingerprint;
  const documents = await prisma.knowledgeDocument.findMany({
    where: { status: 'READY', sourceType: 'wikipedia' },
    select: { id: true, title: true, movieId: true, metadata: true },
    orderBy: { title: 'asc' },
  });
  const pending = documents.filter(
    ({ metadata }) =>
      (metadata as Record<string, unknown> | null)?.embeddingModel !== fingerprint,
  );
  console.log(
    `[rechunk] ${documents.length} documents, ${pending.length} to rebuild as ${fingerprint}` +
      `${dryRun ? ' (dry run)' : ''}`,
  );

  const startedAt = performance.now();
  let rebuilt = 0;
  let before = 0;
  let after = 0;
  for (const document of pending.slice(0, limit)) {
    const rows = await prisma.knowledgeChunk.findMany({
      where: { documentId: document.id },
      select: { content: true, metadata: true },
      orderBy: { chunkIndex: 'asc' },
    });
    if (!rows.length) continue;
    const meta = (rows[0]!.metadata ?? {}) as Record<string, unknown>;
    const source: ChunkSource = {
      title: text(meta.movieTitle) ?? document.title,
      releaseYear: number(meta.movieYear) ?? 0,
      imdbId: text(meta.imdbId),
      wikipediaUrl: text(meta.sourceUrl) ?? '',
      pageId: number(meta.pageId) ?? 0,
      revisionId: number(meta.revisionId) ?? 0,
      infobox: (meta.infobox as Record<string, string> | undefined) ?? {},
      sections: sectionsOf(rows as ChunkRow[]),
    };
    const chunks = ChunkGenerator.generate(source);
    before += rows.length;
    after += chunks.length;
    if (dryRun) {
      rebuilt++;
      continue;
    }

    const embeddings: number[][] = [];
    for (let offset = 0; offset < chunks.length; offset += EMBED_BATCH)
      embeddings.push(
        ...(await LocalEmbeddingService.embed(
          chunks
            .slice(offset, offset + EMBED_BATCH)
            .map((chunk) =>
              embeddingText(
                text(chunk.metadata.contextHeader) ?? undefined,
                chunk.content,
              ),
            ),
        )),
      );

    await prisma.$transaction(
      async (tx) => {
        await VectorRepository.replaceChunks(
          document.id,
          chunks.map((chunk, index) => ({
            content: chunk.content,
            tokenCount: Math.ceil(chunk.content.length / 4),
            metadata: {
              ...chunk.metadata,
              movieId: document.movieId,
              embeddingModel: fingerprint,
              embeddingDimensions: LocalEmbeddingService.dimensions,
            },
            embedding: embeddings[index]!,
          })),
          tx,
        );
        await tx.knowledgeDocument.update({
          where: { id: document.id },
          data: {
            metadata: {
              ...((document.metadata as Record<string, unknown> | null) ?? {}),
              embeddingModel: fingerprint,
              embeddingDimensions: LocalEmbeddingService.dimensions,
            },
          },
        });
      },
      { timeout: 60_000 },
    );
    rebuilt++;
    if (rebuilt % 25 === 0)
      console.log(
        `[rechunk] ${rebuilt}/${Math.min(pending.length, limit)} documents ` +
          `(${Math.round((performance.now() - startedAt) / 1000)}s)`,
      );
  }

  console.log(
    `[rechunk] ${dryRun ? 'would rebuild' : 'rebuilt'} ${rebuilt} documents: ` +
      `${before} → ${after} chunks in ${Math.round((performance.now() - startedAt) / 1000)}s`,
  );
};

main()
  .catch((error: unknown) => {
    console.error(
      error instanceof Error ? (error.stack ?? error.message) : String(error),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    redis.disconnect();
  });
