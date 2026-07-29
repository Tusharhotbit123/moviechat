import type { CompactRetrievedChunk, Retriever } from '@/interfaces/retrieval';
import type { RetrievedChunk } from '@/interfaces/rag';
import { VectorRepository } from '@/repositories/rag';
import { LocalEmbeddingService } from '@/services/embeddings';

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {};

const compact = (chunk: RetrievedChunk): CompactRetrievedChunk => {
  const metadata = record(chunk.metadata);
  const section = typeof metadata.section === 'string' ? metadata.section : undefined;

  return {
    id: chunk.id,
    score: Math.max(0, Math.min(1, chunk.score)),
    source: chunk.sourceUri || chunk.title,
    ...(section ? { section } : {}),
    text: chunk.content,
  };
};

export const PgVectorRetriever: Retriever = {
  name: 'pgvector',
  supports: (strategy) => strategy === 'SEMANTIC' || strategy === 'HYBRID',
  retrieve: async (query) => {
    const [embedding] = await LocalEmbeddingService.embed([query.normalizedQuery]);
    if (!embedding) return [];

    return (await VectorRepository.semanticSearch(embedding, 24)).map(compact);
  },
};

const terms = (value: string): string[] =>
  value.toLocaleLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [];

const bm25Score = (query: readonly string[], text: string): number => {
  const document = terms(text);
  if (!query.length || !document.length) return 0;
  const frequencies = new Map<string, number>();
  for (const term of document) frequencies.set(term, (frequencies.get(term) ?? 0) + 1);
  const averageLength = 120;
  const k1 = 1.2;
  const b = 0.75;
  const score = [...new Set(query)].reduce((sum, term) => {
    const frequency = frequencies.get(term) ?? 0;

    return (
      sum +
      (frequency * (k1 + 1)) /
        (frequency + k1 * (1 - b + b * (document.length / averageLength)))
    );
  }, 0);

  return Math.min(1, score / Math.max(1, new Set(query).size));
};

export const Bm25Retriever: Retriever = {
  name: 'bm25',
  supports: (strategy) => strategy === 'KEYWORD' || strategy === 'HYBRID',
  retrieve: async (query) => {
    const rows = await VectorRepository.keywordSearch(query.normalizedQuery, 24);

    return rows.map((row) => ({
      ...compact(row),
      score: bm25Score(
        query.semanticTokens,
        `${row.title} ${String(record(row.metadata).section ?? '')} ${row.content}`,
      ),
    }));
  },
};

export const ExactEntityRetriever: Retriever = {
  name: 'exact-entity',
  supports: (strategy) => strategy === 'EXACT_ENTITY' || strategy === 'HYBRID',
  retrieve: async (_query, analysis) =>
    (
      await VectorRepository.exactEntitySearch(
        analysis.entities.map(({ normalizedValue }) => normalizedValue),
        24,
      )
    ).map(compact),
};

export const ConversationMemoryRetriever: Retriever = {
  name: 'conversation-memory',
  supports: (strategy) => strategy === 'MEMORY',
  retrieve: async () => [],
};

export const defaultRetrievers: readonly Retriever[] = [
  PgVectorRetriever,
  Bm25Retriever,
  ExactEntityRetriever,
  ConversationMemoryRetriever,
];
