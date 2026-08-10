import type { CompactRetrievedChunk, Retriever } from '@/interfaces/retrieval';
import type { RetrievedChunk, RetrievalFilter } from '@/interfaces/rag';
import type { QueryAnalysisResult } from '@/interfaces/query-understanding';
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
  'a', 'about', 'after', 'an', 'and', 'are', 'be', 'before', 'by', 'did', 'do',
  'does', 'for', 'from', 'give', 'in', 'is', 'me', 'movie', 'movies', 'of',
  'other', 'please', 'recommend', 'tell', 'that', 'the', 'to', 'was', 'were',
  'what', 'when', 'where', 'which', 'who', 'why', 'with',
]);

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

const constraintTerms = (
  constraints: QueryAnalysisResult['constraints'],
): string[] => {
  const result: string[] = [];
  for (const key of ['director', 'actor'] as const) {
    const value = constraints[key];
    const values = Array.isArray(value) ? value : [value];
    for (const item of values)
      if (typeof item === 'string') result.push(item, key === 'actor' ? 'starring' : key);
  }

  return result;
};

export const keywordRetrievalQuery = (
  query: Parameters<Retriever['retrieve']>[0],
  analysis: QueryAnalysisResult,
): string => {
  const structured = constraintTerms(analysis.constraints);
  const entities = analysis.entities.map(({ normalizedValue }) => normalizedValue);
  if (structured.length || entities.length)
    return [...new Set([...structured, ...entities])].join(' ');

  return [...new Set(query.semanticTokens
    .filter((token) => token.length >= 2 && !STOP_WORDS.has(token.toLocaleLowerCase())))]
    .join(' ');
};

export const Bm25Retriever: Retriever = {
  name: 'bm25',
  supports: (strategy) => strategy === 'KEYWORD' || strategy === 'HYBRID',
  retrieve: async (query, analysis, filter) => {
    const lexicalQuery = keywordRetrievalQuery(query, analysis);
    if (!lexicalQuery) return [];
    const rows = await VectorRepository.keywordSearch(lexicalQuery, 24, filter);
    const lexicalTerms = terms(lexicalQuery);

    return rows.map((row) => ({
      ...compact(row),
      score: Math.min(1,
        bm25Score(
          lexicalTerms,
          `${row.title} ${String(record(row.metadata).section ?? '')} ${row.content}`,
        ) * 0.75 + Math.max(0, row.score) * 0.25),
    }));
  },
};

export const ExactEntityRetriever: Retriever = {
  name: 'exact-entity',
  supports: (strategy) => strategy === 'EXACT_ENTITY' || strategy === 'HYBRID',
  retrieve: async (_query, analysis, filter?: RetrievalFilter) =>
    (
      await VectorRepository.exactEntitySearch(
        analysis.entities
          .filter(({ type }) => type === 'MOVIE')
          .map(({ normalizedValue }) => normalizedValue),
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
