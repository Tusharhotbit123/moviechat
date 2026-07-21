import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  RetrievalLayer,
  RetrievalProvider,
  RetrievalResult,
} from '@/interfaces/rag';
import { AdaptiveRetrievalService, IntentClassifierService } from '@/services/rag';

const result = (
  provider: string,
  layer: RetrievalLayer,
  confidence: number,
): RetrievalResult => ({
  provider,
  layer,
  confidence,
  freshness: 0.9,
  relevance: confidence,
  structuredData: null,
  textChunks: confidence
    ? [
        {
          id: `${provider}-1`,
          documentId: `${provider}-document`,
          title: 'Interstellar',
          content: `${provider} facts`,
          sourceUri: `${provider}:1`,
          score: confidence,
          metadata: {},
        },
      ]
    : [],
  citations: [],
});

const provider = (
  id: string,
  layer: RetrievalLayer,
  confidence: number,
): RetrievalProvider & { search: ReturnType<typeof vi.fn> } => ({
  id,
  layer,
  supports: () => true,
  search: vi.fn(async () => result(id, layer, confidence)),
});

afterEach(() => AdaptiveRetrievalService.resetProviders());

describe('IntentClassifierService', () => {
  it.each([
    ['Explain the ending of Interstellar', 'knowledge'],
    ['What was the budget of Interstellar?', 'metadata'],
    ['Latest news about the next Dune movie', 'live_information'],
    ['Show me the official trailer for Arrival', 'assets'],
    ['Give me a complete production history and deep analysis', 'deep_research'],
  ])('classifies %s as %s', (query, expected) => {
    expect(IntentClassifierService.classify(query).type).toBe(expected);
  });
});

describe('AdaptiveRetrievalService', () => {
  it('stops after sufficient local knowledge', async () => {
    const local = provider('local', 1, 0.96);
    const tmdb = provider('tmdb', 2, 0.96);
    const web = provider('web', 3, 0.96);
    AdaptiveRetrievalService.resetProviders([local, tmdb, web]);

    const outcome = await AdaptiveRetrievalService.retrieve(
      'Explain the ending of Interstellar',
    );

    expect(outcome.stoppedAfterLayer).toBe(1);
    expect(local.search).toHaveBeenCalledOnce();
    expect(tmdb.search).not.toHaveBeenCalled();
    expect(web.search).not.toHaveBeenCalled();
  });

  it('uses TMDB for structured metadata even when local confidence is high', async () => {
    const local = provider('local', 1, 0.96);
    const tmdb = provider('tmdb', 2, 0.96);
    const web = provider('web', 3, 0.96);
    AdaptiveRetrievalService.resetProviders([local, tmdb, web]);

    const outcome = await AdaptiveRetrievalService.retrieve(
      'What was the budget of Interstellar?',
    );

    expect(outcome.stoppedAfterLayer).toBe(2);
    expect(tmdb.search).toHaveBeenCalledOnce();
    expect(web.search).not.toHaveBeenCalled();
  });

  it('uses web search for live information without an unnecessary TMDB call', async () => {
    const local = provider('local', 1, 0.96);
    const tmdb = provider('tmdb', 2, 0.96);
    const web = provider('web', 3, 0.96);
    AdaptiveRetrievalService.resetProviders([local, tmdb, web]);

    const outcome = await AdaptiveRetrievalService.retrieve(
      'Latest news about Interstellar',
    );

    expect(outcome.stoppedAfterLayer).toBe(3);
    expect(tmdb.search).not.toHaveBeenCalled();
    expect(web.search).toHaveBeenCalledOnce();
  });

  it('progressively runs all research layers for deep research', async () => {
    const local = provider('local', 1, 0.96);
    const tmdb = provider('tmdb', 2, 0.96);
    const web = provider('web', 3, 0.96);
    AdaptiveRetrievalService.resetProviders([local, tmdb, web]);

    const outcome = await AdaptiveRetrievalService.retrieve(
      'Give me a complete deep analysis of Interstellar',
    );

    expect(outcome.results.map(({ provider }) => provider)).toEqual([
      'local',
      'tmdb',
      'web',
    ]);
  });
});
