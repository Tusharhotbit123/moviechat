import type { CompactRetrievedChunk, Retriever } from '@/interfaces/retrieval';
import type { RetrievedChunk, RetrievalFilter } from '@/interfaces/rag';
import type { QueryFilters, QueryUnderstanding } from '@/interfaces/query-understanding';
import { VectorRepository } from '@/repositories/rag';
import { LocalEmbeddingService } from '@/services/knowledge/embeddings';

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {};

const compact = (chunk: RetrievedChunk): CompactRetrievedChunk => {
  const metadata = record(chunk.metadata);
  const section = typeof metadata.section === 'string' ? metadata.section : undefined;

  return {
    id: chunk.id,
    documentId: chunk.documentId,
    ...(chunk.movieId ? { movieId: chunk.movieId } : {}),
    movieTitle: chunk.title.replace(/\s+\(film\)$/iu, '').trim(),
    score: Math.max(0, Math.min(1, chunk.score)),
    source: chunk.sourceUri || chunk.title,
    ...(section ? { section } : {}),
    text: chunk.content,
    metadata: chunk.metadata,
  };
};

export const PgVectorRetriever: Retriever = {
  name: 'pgvector',
  supports: (strategy) => strategy === 'SEMANTIC' || strategy === 'HYBRID',
  retrieve: async (query, _analysis, filter) => {
    const [embedding] = await LocalEmbeddingService.embed([query.normalizedQuery]);
    if (!embedding) return [];

    return (await VectorRepository.semanticSearch(embedding, 24, filter)).map(compact);
  },
};

const STOP_WORDS = new Set([
  'a',
  'about',
  'after',
  'an',
  'and',
  'are',
  'be',
  'before',
  'by',
  'did',
  'do',
  'does',
  'for',
  'from',
  'give',
  'in',
  'is',
  'me',
  'movie',
  'movies',
  'of',
  'other',
  'please',
  'recommend',
  'tell',
  'that',
  'the',
  'to',
  'was',
  'were',
  'what',
  'when',
  'where',
  'which',
  'who',
  'why',
  'with',
]);

const constraintTerms = (filters: QueryFilters): string[] => {
  const result: string[] = [];
  for (const key of ['director', 'actor'] as const) {
    const value = filters[key];
    const values = Array.isArray(value) ? value : [value];
    for (const item of values)
      if (typeof item === 'string') result.push(item, key === 'actor' ? 'starring' : key);
  }

  return result;
};

export const keywordRetrievalQuery = (
  query: Parameters<Retriever['retrieve']>[0],
  understanding: QueryUnderstanding,
): string => {
  const structured = constraintTerms(understanding.filters);
  const entities = understanding.entities.map(({ name }) => name);
  if (structured.length || entities.length)
    return [...new Set([...structured, ...entities])].join(' ');

  return [
    ...new Set(
      query.semanticTokens.filter(
        (token) => token.length >= 2 && !STOP_WORDS.has(token.toLocaleLowerCase()),
      ),
    ),
  ].join(' ');
};

export const Bm25Retriever: Retriever = {
  name: 'bm25',
  supports: (strategy) => strategy === 'KEYWORD' || strategy === 'HYBRID',
  retrieve: async (query, understanding, filter) => {
    const lexicalQuery = keywordRetrievalQuery(query, understanding);
    if (!lexicalQuery) return [];
    // Names and constraints must all match; descriptive queries match any
    // term and rely on ts_rank_cd to favour chunks that match more of them.
    const structured =
      understanding.entities.length > 0 ||
      constraintTerms(understanding.filters).length > 0;
    const rows = await VectorRepository.keywordSearch(
      lexicalQuery,
      24,
      filter,
      structured ? 'all' : 'any',
    );

    return rows.map(compact);
  },
};

export const ExactEntityRetriever: Retriever = {
  name: 'exact-entity',
  supports: (strategy) => strategy === 'EXACT_ENTITY' || strategy === 'HYBRID',
  retrieve: async (_query, understanding, filter?: RetrievalFilter) =>
    (
      await VectorRepository.exactEntitySearch(
        understanding.entities
          .filter(({ type }) => type === 'MOVIE')
          .map(({ name }) => name),
        24,
        filter,
      )
    ).map(compact),
};

export const defaultRetrievers: readonly Retriever[] = [
  PgVectorRetriever,
  Bm25Retriever,
  ExactEntityRetriever,
];
