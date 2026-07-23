import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdaptiveRetrievalService, RetrievalService } from '@/services/rag';
import { Intent } from '@/services/query-understanding';

afterEach(() => vi.restoreAllMocks());

describe('AdaptiveRetrievalService', () => {
  it('retrieves only through the persisted local knowledge provider', async () => {
    const retrieve = vi.spyOn(RetrievalService, 'retrieve').mockResolvedValue([
      {
        id: 'chunk-1',
        documentId: 'document-1',
        title: 'Arrival',
        content: 'Arrival is a film.',
        sourceUri: 'https://en.wikipedia.org/?curid=1',
        score: 0.95,
        metadata: { section: 'Lead' },
      },
    ]);

    const outcome = await AdaptiveRetrievalService.retrieve({
      intent: Intent.MOVIE_FACT,
      entities: ['Arrival'],
      section: null,
      filters: {},
      retrievalStrategy: 'HYBRID',
      needsClarification: false,
      rewrittenQuery: 'Tell me about Arrival',
      executionPlan: {
        operations: [{ type: 'ENTITY_LOOKUP', entity: 'Arrival' }],
      },
    });

    expect(retrieve).toHaveBeenCalledOnce();
    expect(retrieve).toHaveBeenCalledWith('Tell me about Arrival', { topK: 10 });
    expect(outcome.stoppedAfterLayer).toBe(1);
    expect(outcome.results.map(({ provider }) => provider)).toEqual(['local-knowledge']);
    expect(outcome.chunks).toHaveLength(1);
  });

  it('rejects registration of external retrieval providers', () => {
    expect(() =>
      AdaptiveRetrievalService.register({
        id: 'external',
        layer: 2,
        supports: () => true,
        search: async () => ({
          provider: 'external',
          layer: 2,
          confidence: 1,
          freshness: 1,
          relevance: 1,
          structuredData: null,
          textChunks: [],
          citations: [],
        }),
      }),
    ).toThrow(/External retrieval providers are disabled/);
  });
});
