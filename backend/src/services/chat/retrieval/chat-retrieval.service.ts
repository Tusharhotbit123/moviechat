import { performance } from 'node:perf_hooks';
import type {
  RetrievalEngineResult,
  RetrievalReranker,
  Retriever,
} from '@/interfaces/retrieval';
import type { QueryAnalysisResult } from '@/interfaces/query-understanding';
import type { RetrievalFilter } from '@/interfaces/rag';
import type { CanonicalQuery } from '@/services/chat/preprocessing';
import { processRetrievalResults, selectRetrievers } from './retrieval-components.js';
import { defaultRetrievers } from './retrievers.js';

export type ChatRetrievalServiceDependencies = Readonly<{
  retrievers?: readonly Retriever[];
  reranker?: RetrievalReranker;
  topN?: number;
  filter?: RetrievalFilter;
}>;

export class ChatRetrievalService {
  static async retrieve(
    query: CanonicalQuery,
    analysis: QueryAnalysisResult,
    dependencies: ChatRetrievalServiceDependencies = {},
  ): Promise<RetrievalEngineResult> {
    const startedAt = performance.now();
    const registry = dependencies.retrievers ?? defaultRetrievers;
    const filter = dependencies.filter ?? {
      constraints: analysis.constraints,
      movieIds: [],
    };
    const hasNonMovieEntity = analysis.entities.some(({ type }) => type !== 'MOVIE');
    const selectionStrategy = analysis.retrievalStrategy === 'EXACT_ENTITY'
      && hasNonMovieEntity
      ? 'HYBRID'
      : analysis.retrievalStrategy;
    const selected = selectRetrievers(selectionStrategy, registry);
    const resultSets = await Promise.all(
      selected.map((retriever) =>
        retriever.retrieve(query, analysis, filter)),
    );
    const result = processRetrievalResults(
      query,
      analysis,
      resultSets,
      dependencies,
    );

    return {
      strategy: analysis.retrievalStrategy,
      chunks: result.chunks,
      retrievalTimeMs: performance.now() - startedAt,
      totalChunks: result.chunks.length,
      confidence: result.confidence,
      diagnostics: {
        retrieversUsed: selected.map(({ name }) => name),
        retrieverResultCounts: Object.fromEntries(
          selected.map(({ name }, index) => [name, resultSets[index]?.length ?? 0]),
        ),
        preRerankCount: result.preRerankCount,
        postRerankCount: result.postRerankCount,
        usableEvidenceCount: result.usableEvidenceCount,
      },
    };
  }
}
