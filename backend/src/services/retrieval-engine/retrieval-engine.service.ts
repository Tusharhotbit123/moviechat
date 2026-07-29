import { performance } from 'node:perf_hooks';
import type {
  RetrievalEngineResult,
  RetrievalReranker,
  Retriever,
} from '@/interfaces/retrieval';
import type { QueryAnalysisResult } from '@/interfaces/query-understanding';
import type { CanonicalQuery } from '@/services/preprocessing';
import {
  ChunkDeduplicator,
  DeterministicRetrievalReranker,
  ResultFusion,
  RetrievalConfidenceCalculator,
  RetrievalStrategyRouter,
} from './retrieval-components.js';
import { defaultRetrievers } from './retrievers.js';

export type RetrievalEngineDependencies = Readonly<{
  retrievers?: readonly Retriever[];
  reranker?: RetrievalReranker;
  topN?: number;
}>;

export class RetrievalEngine {
  static async retrieve(
    query: CanonicalQuery,
    analysis: QueryAnalysisResult,
    dependencies: RetrievalEngineDependencies = {},
  ): Promise<RetrievalEngineResult> {
    const startedAt = performance.now();
    const registry = dependencies.retrievers ?? defaultRetrievers;
    const selected = RetrievalStrategyRouter.select(analysis.retrievalStrategy, registry);
    const resultSets = await Promise.all(
      selected.map((retriever) => retriever.retrieve(query, analysis)),
    );
    const fused = ResultFusion.fuse(resultSets);
    const deduplicated = ChunkDeduplicator.deduplicate(fused);
    const reranked = (dependencies.reranker ?? DeterministicRetrievalReranker).rerank(
      query,
      analysis,
      deduplicated,
    );
    const chunks = reranked.slice(0, Math.min(50, Math.max(1, dependencies.topN ?? 8)));

    return {
      strategy: analysis.retrievalStrategy,
      chunks,
      retrievalTimeMs: performance.now() - startedAt,
      totalChunks: chunks.length,
      confidence: RetrievalConfidenceCalculator.calculate(chunks),
    };
  }
}
