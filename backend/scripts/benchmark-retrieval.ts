import { performance } from 'node:perf_hooks';
import { prisma } from '../src/config/database.js';
import { redis } from '../src/config/redis.js';
import { VectorRepository } from '../src/repositories/rag/vector.repository.js';
import { LocalEmbeddingService } from '../src/services/knowledge/embeddings/local-embedding.service.js';

const cases = Object.freeze([
  ['a science fiction film about astronauts traveling through a wormhole to save humanity', 'Interstellar'],
  ['a thief enters layered dreams to plant an idea in a target', 'Inception'],
  ['genetically engineered dinosaurs escape in an island theme park', 'Jurassic Park'],
  ['a hobbit begins a quest to destroy a powerful ring in Middle-earth', 'The Lord of the Rings: The Fellowship of the Ring'],
  ['a mathematician helps crack the Enigma code during World War II', 'The Imitation Game'],
  ['toys come alive when their owner Andy is away', 'Toy Story'],
  ['the Corleone mafia family and transfer of power from father to son', 'The Godfather'],
] as const);

const main = async (): Promise<void> => {
  await LocalEmbeddingService.embed(['retrieval benchmark warmup']);
  let embeddingMs = 0;
  let searchMs = 0;
  let reciprocalRank = 0;
  let recallAt1 = 0;
  let recallAt3 = 0;
  let recallAt5 = 0;
  const details = [];

  for (const [query, expected] of cases) {
    const embeddingStartedAt = performance.now();
    const [embedding] = await LocalEmbeddingService.embed([query]);
    embeddingMs += performance.now() - embeddingStartedAt;
    const searchStartedAt = performance.now();
    const hits = await VectorRepository.semanticSearch(embedding!, 10);
    searchMs += performance.now() - searchStartedAt;
    const titles = [...new Set(hits.map(({ title }) => title))];
    const rank = titles.indexOf(expected) + 1;
    if (rank > 0) {
      reciprocalRank += 1 / rank;
      recallAt1 += Number(rank <= 1);
      recallAt3 += Number(rank <= 3);
      recallAt5 += Number(rank <= 5);
    }
    details.push({ query, expected, rank: rank || null, top: titles.slice(0, 5) });
  }

  const count = cases.length;
  console.log(JSON.stringify({
    model: LocalEmbeddingService.model,
    fingerprint: LocalEmbeddingService.fingerprint,
    dimensions: LocalEmbeddingService.dimensions,
    cases: count,
    recallAt1: recallAt1 / count,
    recallAt3: recallAt3 / count,
    recallAt5: recallAt5 / count,
    meanReciprocalRank: reciprocalRank / count,
    meanEmbeddingMs: embeddingMs / count,
    meanSearchMs: searchMs / count,
    details,
  }, null, 2));
};

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    redis.disconnect();
  });
