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
    const filter = dependencies.filter ?? {
      constraints: understanding.filters,
      movieIds: [],
    };
    const strategy: RetrievalStrategy =
      understanding.intent === Intent.GENERAL_CHAT ||
      understanding.intent === Intent.CLARIFICATION
        ? 'NONE'
        : understanding.intent === Intent.DISCOVERY
          ? 'KEYWORD'
          : understanding.intent === Intent.ENTITY_INFO &&
              understanding.entities.length > 0 &&
              understanding.entities.every(({ type }) => type === 'MOVIE')
            ? 'EXACT_ENTITY'
            : 'HYBRID';
    const selected = selectRetrievers(strategy, registry);
    const resultSets = await Promise.all(
      selected.map((retriever) => retriever.retrieve(query, understanding, filter)),
    );
    const result = processRetrievalResults(
      query,
      understanding,
      resultSets,
      dependencies,
    );

    return {
      strategy,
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
