import type {
  CompactRetrievedChunk,
  RetrievalReranker,
  Retriever,
} from '@/interfaces/retrieval';
import { MIN_USABLE_RETRIEVAL_SCORE } from '@/interfaces/retrieval';
import type { QueryUnderstanding } from '@/interfaces/query-understanding';
import type { RetrievalStrategy } from '@/interfaces/retrieval';
import type { CanonicalQuery } from '@/services/chat/preprocessing';

export const selectRetrievers = (
  strategy: RetrievalStrategy,
  registry: readonly Retriever[],
): readonly Retriever[] =>
  strategy === 'NONE' ? [] : registry.filter((retriever) => retriever.supports(strategy));

const fuse = (
  resultSets: readonly (readonly CompactRetrievedChunk[])[],
): readonly CompactRetrievedChunk[] => {
  const fused = new Map<string, CompactRetrievedChunk>();
  for (const chunks of resultSets) {
    for (const chunk of chunks) {
      const score = Math.max(0, Math.min(1, chunk.score));
      const existing = fused.get(chunk.id);
      if (!existing || score > existing.score) fused.set(chunk.id, { ...chunk, score });
    }
  }

  return [...fused.values()];
};

const deduplicate = (
  chunks: readonly CompactRetrievedChunk[],
): readonly CompactRetrievedChunk[] => {
  const unique = new Map<string, CompactRetrievedChunk>();
  for (const chunk of chunks) {
    const fingerprint = chunk.text.toLocaleLowerCase().replace(/\s+/gu, ' ').trim();
    const existing = unique.get(fingerprint);
    if (!existing || chunk.score > existing.score) unique.set(fingerprint, chunk);
  }

  return [...unique.values()];
};

const tokens = (value: string): Set<string> =>
  new Set(value.toLocaleLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []);

const STOP_WORDS = new Set([
  'about',
  'after',
  'and',
  'are',
  'before',
  'by',
  'did',
  'does',
  'for',
  'from',
  'give',
  'has',
  'have',
  'into',
  'movie',
  'movies',
  'other',
  'please',
  'recommend',
  'tell',
  'that',
  'the',
  'their',
  'them',
  'there',
  'these',
  'this',
  'those',
  'was',
  'were',
  'what',
  'when',
  'where',
  'which',
  'who',
  'with',
  'would',
]);

const meaningfulTokens = (values: readonly string[]): Set<string> =>
  new Set(
    values
      .flatMap((value) => [...tokens(value)])
      .filter((token) => !STOP_WORDS.has(token)),
  );

const filterPhrases = (understanding: QueryUnderstanding): string[] =>
  Object.values(understanding.filters).flatMap((value) =>
    Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string')
      : typeof value === 'string'
        ? [value]
        : [],
  );

const sectionRelevance = (queryTerms: Set<string>, section: string): number => {
  const normalized = section.toLocaleLowerCase();
  const asksCast = ['actor', 'actors', 'cast', 'character', 'played', 'starring'].some(
    (term) => queryTerms.has(term),
  );
  const asksDirector = ['direct', 'directed', 'director'].some((term) =>
    queryTerms.has(term),
  );
  const asksRelease = ['release', 'released', 'year'].some((term) =>
    queryTerms.has(term),
  );
  const scores: number[] = [];
  if (asksCast)
    scores.push(
      normalized === 'cast'
        ? 1
        : normalized === 'infobox'
          ? 0.85
          : normalized === 'lead'
            ? 0.7
            : normalized === 'casting'
              ? 0.65
              : 0,
    );
  if (asksDirector)
    scores.push(
      normalized === 'infobox'
        ? 1
        : normalized === 'lead'
          ? 0.8
          : normalized.includes('director')
            ? 0.7
            : 0,
    );
  if (asksRelease)
    scores.push(
      normalized === 'infobox'
        ? 1
        : normalized.includes('release')
          ? 0.9
          : normalized === 'lead'
            ? 0.6
            : 0,
    );
  if (!scores.length) {
    const sectionTerms = tokens(normalized);

    return [...sectionTerms].some((term) => queryTerms.has(term)) ? 1 : 0;
  }

  return scores.reduce((sum, score) => sum + score, 0) / scores.length;
};

const chunkIndex = (chunk: CompactRetrievedChunk): number => {
  const metadata =
    chunk.metadata && typeof chunk.metadata === 'object'
      ? (chunk.metadata as Record<string, unknown>)
      : {};

  return typeof metadata.chunkIndex === 'number'
    ? metadata.chunkIndex
    : Number.MAX_SAFE_INTEGER;
};

const deterministicReranker: RetrievalReranker = {
  rerank: (query, understanding, chunks) => {
    const queryTerms = meaningfulTokens(query.semanticTokens);
    const phrases = [
      ...understanding.entities.map(({ name }) => name),
      ...filterPhrases(understanding),
    ].map((value) => value.toLocaleLowerCase());

    return chunks
      .map((chunk) => {
        const searchable = `${chunk.movieTitle ?? ''} ${chunk.section ?? ''} ${chunk.text}`;
        const chunkTerms = tokens(searchable);
        const overlap =
          [...queryTerms].filter((term) => chunkTerms.has(term)).length /
          Math.max(1, queryTerms.size);
        const lowered = searchable.toLocaleLowerCase();
        const phraseMatch = phrases.length
          ? phrases.filter((phrase) => lowered.includes(phrase)).length / phrases.length
          : 0;
        const sectionMatch = chunk.section
          ? sectionRelevance(queryTerms, chunk.section)
          : 0;
        const score = Math.min(
          1,
          chunk.score * 0.5 + overlap * 0.2 + phraseMatch * 0.15 + sectionMatch * 0.15,
        );

        return { ...chunk, score };
      })
      .sort(
        (left, right) =>
          right.score - left.score ||
          chunkIndex(left) - chunkIndex(right) ||
          left.id.localeCompare(right.id),
      );
  },
};

const confidence = (chunks: readonly CompactRetrievedChunk[]): number => {
  if (!chunks.length) return 0;
  const sample = chunks.slice(0, 3);

  return sample.reduce((sum, { score }) => sum + score, 0) / sample.length;
};

export const processRetrievalResults = (
  query: CanonicalQuery,
  understanding: QueryUnderstanding,
  resultSets: readonly (readonly CompactRetrievedChunk[])[],
  options: Readonly<{ reranker?: RetrievalReranker; topN?: number }>,
) => {
  const fused = fuse(resultSets);
  const unique = deduplicate(fused);
  const reranked = (options.reranker ?? deterministicReranker).rerank(
    query,
    understanding,
    unique,
  );
  const usable = reranked.filter(({ score }) => score >= MIN_USABLE_RETRIEVAL_SCORE);
  const chunks = usable.slice(0, Math.min(50, Math.max(1, options.topN ?? 8)));

  return {
    chunks,
    confidence: confidence(chunks),
    preRerankCount: unique.length,
    postRerankCount: reranked.length,
    usableEvidenceCount: usable.length,
  };
};
