import type {
  ContextAssemblyInput,
  ContextAssemblyResult,
  ContextSource,
} from '@/interfaces/context';
import type { QueryUnderstanding } from '@/interfaces/query-understanding';
import type { CanonicalQuery } from '@/services/chat/preprocessing';
import {
  ContextCompressor,
  ContextDeduplicator,
  ContextRanker,
  ContextSourceRegistry,
  TokenEstimator,
} from './context-components.js';
import { defaultContextSources } from './context-sources.js';

const DEFAULT_CONTEXT_TOKEN_BUDGET = 4_000;

export type ContextAssemblyDependencies = Readonly<{
  sources?: readonly ContextSource[];
  maximumTokens?: number;
}>;

export class ContextAssemblyEngine {
  static async assemble(
    query: CanonicalQuery,
    understanding: QueryUnderstanding,
    input: ContextAssemblyInput,
    dependencies: ContextAssemblyDependencies = {},
  ): Promise<ContextAssemblyResult> {
    const startedAt = performance.now();

    const sources = ContextSourceRegistry.list(
      dependencies.sources ?? defaultContextSources,
    );
    const sourceBlocks = await Promise.all(
      sources.map((source) => source.getContext(query, understanding, input)),
    );
    const deduplicated = ContextDeduplicator.deduplicate(sourceBlocks.flat());
    const ranked = ContextRanker.rank(deduplicated);
    const blocks = ContextCompressor.fit(
      ranked,
      dependencies.maximumTokens ?? DEFAULT_CONTEXT_TOKEN_BUDGET,
    );

    return Object.freeze({
      blocks: Object.freeze([...blocks]),
      estimatedTokens: TokenEstimator.estimateBlocks(blocks),
      totalBlocks: blocks.length,
      processingTimeMs: performance.now() - startedAt,
    });
  }
}
