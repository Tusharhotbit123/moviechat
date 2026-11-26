import type {
  CompactRetrievedChunk,
  RetrievalReranker,
  Retriever,
} from '@/interfaces/retrieval';
import { MIN_USABLE_RETRIEVAL_SCORE } from '@/interfaces/retrieval';
import type { QueryUnderstanding } from '@/interfaces/query-understanding';
import type { RetrievalStrategy } from '@/interfaces/retrieval';
import { logger } from '@/logger';
import type { CanonicalQuery } from '@/services/chat/preprocessing';
import { LocalRerankerService } from '@/services/knowledge/embeddings/local-reranker.service.js';
import { embeddingText } from '@/services/knowledge/wikipedia/chunk-generator.service.js';

export const selectRetrievers = (
  strategy: RetrievalStrategy,
  registry: readonly Retriever[],
): readonly Retriever[] =>
  strategy === 'NONE' ? [] : registry.filter((retriever) => retriever.supports(strategy));

/** Standard RRF damping constant; dampens the gap between neighbouring ranks. */
const RRF_K = 60;

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {};

/**
 * Reciprocal rank fusion. Retriever scores (cosine similarity, ts_rank, exact
 * match) are on different scales, so fusion uses only each list's ranks:
 * score = Σ 1 / (k + rank). It is normalized by the best possible score over
 * the lists that returned anything, so a chunk ranked first everywhere scores 1.
 * Each retriever's raw score is kept in `metadata.retrievalScores`.
 */
export const fuse = (
  resultSets: readonly (readonly CompactRetrievedChunk[])[],
  names: readonly string[] = [],
): readonly CompactRetrievedChunk[] => {
  const fused = new Map<
    string,
    { chunk: CompactRetrievedChunk; rrf: number; raw: Record<string, number> }
  >();
  const lists = resultSets.filter((chunks) => chunks.length > 0);
  resultSets.forEach((chunks, listIndex) => {
    const seen = new Set<string>();
    let rank = 0;
    for (const chunk of [...chunks].sort((left, right) => right.score - left.score)) {
      if (seen.has(chunk.id)) continue;
      seen.add(chunk.id);
      rank++;
      const entry = fused.get(chunk.id) ?? { chunk, rrf: 0, raw: {} };
      entry.rrf += 1 / (RRF_K + rank);
      const name = names[listIndex] ?? `list${listIndex}`;
      entry.raw[name] = Math.max(
        entry.raw[name] ?? Number.NEGATIVE_INFINITY,
        chunk.score,
      );
      fused.set(chunk.id, entry);
    }
  });
  const best = lists.length / (RRF_K + 1);

  return [...fused.values()]
    .map(({ chunk, rrf, raw }) => ({
      ...chunk,
      score: best ? Math.min(1, rrf / best) : 0,
      metadata: { ...record(chunk.metadata), retrievalScores: raw },
    }))
    .sort((left, right) => right.score - left.score);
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
  const metadata = record(chunk.metadata);

  return typeof metadata.chunkIndex === 'number'
    ? metadata.chunkIndex
    : Number.MAX_SAFE_INTEGER;
};

export const deterministicReranker: RetrievalReranker = {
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

/** How many fused chunks the cross-encoder reads; the rest are dropped. */
const CROSS_ENCODER_CANDIDATES = 20;
/**
 * Weight of the cross-encoder in the final score; the rest is the fused rank.
 * The cross-encoder is strong at picking the right section of a movie but can
 * miss loose paraphrases (it scores Parasite ~0 for "a poor family schemes to
 * become employed by a wealthy household"), so neither signal decides alone.
 */
const CROSS_ENCODER_WEIGHT = 0.5;

const contextHeader = (chunk: CompactRetrievedChunk): string | undefined => {
  const header = record(chunk.metadata).contextHeader;

  return typeof header === 'string' ? header : undefined;
};

/**
 * Reorders chunks with the local cross-encoder, which reads the query and
 * each passage together, blended with the fused rank score (both 0–1).
 * Falls back to the deterministic reranker if the model is unavailable.
 */
export const crossEncoderReranker: RetrievalReranker = {
  rerank: async (query, understanding, chunks) => {
    if (!(await LocalRerankerService.available()))
      return deterministicReranker.rerank(query, understanding, chunks);
    const candidates = chunks.slice(0, CROSS_ENCODER_CANDIDATES);
    try {
      const scores = await LocalRerankerService.score(
        query.originalQuery,
        candidates.map((chunk) =>
          embeddingText(
            contextHeader(chunk) ??
              [chunk.movieTitle, chunk.section].filter(Boolean).join(' — '),
            chunk.text,
          ),
        ),
      );

      return candidates
        .map((chunk, index) => ({
          ...chunk,
          score:
            CROSS_ENCODER_WEIGHT * (scores[index] ?? 0) +
            (1 - CROSS_ENCODER_WEIGHT) * chunk.score,
          metadata: {
            ...record(chunk.metadata),
            fusedScore: chunk.score,
            crossEncoderScore: scores[index] ?? 0,
          },
        }))
        .sort(
          (left, right) =>
            right.score - left.score ||
            chunkIndex(left) - chunkIndex(right) ||
            left.id.localeCompare(right.id),
        );
    } catch (error) {
      logger.warn(
        { err: error },
        'Cross-encoder reranking failed; using deterministic reranker',
      );

      return deterministicReranker.rerank(query, understanding, chunks);
    }
  },
};

export const processRetrievalResults = async (
  query: CanonicalQuery,
  understanding: QueryUnderstanding,
  resultSets: readonly (readonly CompactRetrievedChunk[])[],
  options: Readonly<{
    reranker?: RetrievalReranker;
    topN?: number;
    names?: readonly string[];
  }>,
) => {
  const fused = fuse(resultSets, options.names);
  const unique = deduplicate(fused);
  const reranked = await (options.reranker ?? crossEncoderReranker).rerank(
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
