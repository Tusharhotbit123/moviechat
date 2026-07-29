import { afterEach, describe, expect, it, vi } from 'vitest';
import { Intent, type QueryPlan } from '@/interfaces/query-understanding';
import {
  ComparisonEngine,
  ExecutionEngine,
  RecommendationEngine,
} from '@/services/execution';

const emptyResult = {
  structuredData: {},
  documents: [],
  metadata: {},
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('capability engines', () => {
  it('builds a bounded metadata-only recommendation plan', async () => {
    const execute = vi.spyOn(ExecutionEngine, 'execute').mockResolvedValue(emptyResult);
    const plan: QueryPlan = {
      intent: Intent.RECOMMENDATION,
      entities: [],
      section: null,
      filters: { genre: ['Science Fiction'], runtime: { lt: 120 } },
      retrievalStrategy: 'HYBRID',
      needsClarification: false,
      rewrittenQuery: 'recommend short science fiction movies',
      executionPlan: {
        operations: [
          { type: 'METADATA_FILTER', genre: ['Science Fiction'], runtime: { lt: 120 } },
          { type: 'VECTOR_SEARCH' },
        ],
      },
    };

    await RecommendationEngine.execute(plan);

    const routed = execute.mock.calls[0]?.[0];
    expect(routed?.retrievalStrategy).toBe('CATALOG');
    expect(routed?.executionPlan.operations).toEqual([
      { type: 'METADATA_FILTER', genre: ['Science Fiction'], runtime: { lt: 120 } },
      { type: 'SORT', field: 'popularity', direction: 'desc' },
      { type: 'LIMIT', limit: 10 },
    ]);
    expect(routed?.executionPlan.operations).not.toContainEqual({ type: 'VECTOR_SEARCH' });
  });

  it('rejects non-comparison plans at the comparison boundary', async () => {
    await expect(ComparisonEngine.execute({
      intent: Intent.MOVIE_FACT,
    } as QueryPlan)).rejects.toThrow('requires a COMPARISON plan');
  });
});
