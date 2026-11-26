import { performance } from 'node:perf_hooks';
import type {
  RetrievalEngineResult,
  RetrievalReranker,
  RetrievalStrategy,
  Retriever,
} from '@/interfaces/retrieval';
import { Intent, type QueryUnderstanding } from '@/interfaces/query-understanding';
import type { RetrievalFilter } from '@/interfaces/rag';
import type { CanonicalQuery } from '@/services/chat/preprocessing';
import { processRetrievalResults, selectRetrievers } from './retrieval-components.js';
import { defaultRetrievers } from './retrievers.js';

/** Intents about one specific movie, where linked titles narrow the search. */
const MOVIE_SCOPED_INTENTS: ReadonlySet<Intent> = new Set([
  Intent.MOVIE_FACT,
  Intent.ENTITY_INFO,
  Intent.SECTION_QUERY,
  Intent.COMPARISON,
  Intent.EXPLANATION,
  Intent.WHY_QUESTION,
  Intent.HOW_QUESTION,
  Intent.OPINION,
]);
const MIN_FILTERED_RESULTS = 3;

const isFiltered = (filter: RetrievalFilter): boolean =>
  Boolean(filter.movieIds?.length) || Object.keys(filter.constraints ?? {}).length > 0;

export const retrievalFilter = (understanding: QueryUnderstanding): RetrievalFilter => {
  const movieIds = MOVIE_SCOPED_INTENTS.has(understanding.intent)
    ? understanding.entities.flatMap(({ type, movieId }) =>
        type === 'MOVIE' && movieId ? [movieId] : [],
      )
    : [];

  return { constraints: understanding.filters, movieIds: [...new Set(movieIds)] };
};

export type ChatRetrievalServiceDependencies = Readonly<{
  retrievers?: readonly Retriever[];
  reranker?: RetrievalReranker;
  topN?: number;
  filter?: RetrievalFilter;
}>;

export class ChatRetrievalService {
  static async retrieve(
    query: CanonicalQuery,
    understanding: QueryUnderstanding,
    dependencies: ChatRetrievalServiceDependencies = {},
  ): Promise<RetrievalEngineResult> {
    const startedAt = performance.now();
    const registry = dependencies.retrievers ?? defaultRetrievers;
    const filter = dependencies.filter ?? retrievalFilter(understanding);
    const strategy: RetrievalStrategy =
      understanding.intent === Intent.GENERAL_CHAT ||
      understanding.intent === Intent.CLARIFICATION
        ? 'NONE'
        : understanding.intent === Intent.ENTITY_INFO &&
            understanding.entities.length > 0 &&
            understanding.entities.every(({ type }) => type === 'MOVIE')
          ? 'EXACT_ENTITY'
          : 'HYBRID';
    const selected = selectRetrievers(strategy, registry);
    const search = (activeFilter: RetrievalFilter) =>
      Promise.all(
        selected.map((retriever) =>
          retriever.retrieve(query, understanding, activeFilter),
        ),
      );
    let resultSets = await search(filter);
    // Filters come from pattern matching and can be wrong or too narrow; if
    // they leave too little evidence, search once more without them.
    const relaxed =
      !dependencies.filter &&
      isFiltered(filter) &&
      new Set(resultSets.flat().map(({ id }) => id)).size < MIN_FILTERED_RESULTS;
    if (relaxed)
      resultSets = [...resultSets, ...(await search({ constraints: {}, movieIds: [] }))];
    const names = selected.map(({ name }) => name);
    const result = await processRetrievalResults(query, understanding, resultSets, {
      ...dependencies,
      names: relaxed ? [...names, ...names.map((name) => `${name}:relaxed`)] : names,
    });

    return {
      strategy,
      chunks: result.chunks,
      retrievalTimeMs: performance.now() - startedAt,
      totalChunks: result.chunks.length,
      confidence: result.confidence,
      diagnostics: {
        retrieversUsed: selected.map(({ name }) => name),
        filtersRelaxed: relaxed,
        retrieverResultCounts: Object.fromEntries(
          selected.map(({ name }, index) => [name, resultSets[index]?.length ?? 0]),
        ),
        movieIds: filter.movieIds ?? [],
        preRerankCount: result.preRerankCount,
        postRerankCount: result.postRerankCount,
        usableEvidenceCount: result.usableEvidenceCount,
      },
    };
  }
}
