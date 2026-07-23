import type { AdaptiveRetrievalOutcome, RetrievalProvider } from '@/interfaces/rag';
import type { QueryPlan } from '@/interfaces/query-understanding';
import { executeVectorRetrieval } from '@/services/execution/executors/vector.executor.js';

/** @deprecated Query plans are executed through ExecutionEngine. */
export class AdaptiveRetrievalService {
  static register(_provider: RetrievalProvider): void {
    throw new Error(
      'External retrieval providers are disabled; only stored Wikipedia chunks are allowed',
    );
  }

  static resetProviders(_providers?: RetrievalProvider[]): void {}

  static retrieve(
    plan: QueryPlan,
    onStage?: (stage: 'database' | 'tmdb' | 'web' | 'assets') => void,
  ): Promise<AdaptiveRetrievalOutcome> {
    return executeVectorRetrieval(plan, onStage);
  }
}

