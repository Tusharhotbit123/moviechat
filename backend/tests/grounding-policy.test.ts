import { describe, expect, it } from 'vitest';
import { Intent, type QueryUnderstanding } from '@/interfaces/query-understanding';
import type { RetrievalEngineResult } from '@/interfaces/retrieval';
import { GroundingPolicy } from '@/services/chat/generation';

const analysis = (task: QueryUnderstanding['task']): QueryUnderstanding => ({
  intent: task === 'MOVIE_RECOMMENDATION' ? Intent.RECOMMENDATION : Intent.MOVIE_FACT,
  task,
  entities: [],
  filters: {},
});

const retrieval = (
  chunks: RetrievalEngineResult['chunks'],
  confidence = 0.9,
): RetrievalEngineResult => ({
  strategy: 'HYBRID',
  chunks,
  totalChunks: chunks.length,
  confidence,
  retrievalTimeMs: 1,
});

describe('deterministic grounding policy', () => {
  it('blocks factual generation when evidence is missing or weak', () => {
    expect(GroundingPolicy.evaluate(analysis('RAG_QUESTION'), retrieval([], 0))).toEqual({
      allowed: false,
      reason: 'insufficient-chunks',
    });
    expect(
      GroundingPolicy.evaluate(
        analysis('RAG_QUESTION'),
        retrieval([{ id: '1', source: 'catalog', score: 0.2, text: 'A fact.' }], 0.2),
      ),
    ).toEqual({ allowed: false, reason: 'low-confidence' });
  });

  it('requires at least two supported candidates for recommendations', () => {
    const result = retrieval([
      {
        id: '1',
        movieId: 'movie-1',
        movieTitle: 'Arrival',
        source: 'catalog',
        score: 0.9,
        text: 'Arrival is a science-fiction drama.',
      },
    ]);

    expect(GroundingPolicy.evaluate(analysis('MOVIE_RECOMMENDATION'), result)).toEqual({
      allowed: false,
      reason: 'insufficient-chunks',
    });
  });
});
