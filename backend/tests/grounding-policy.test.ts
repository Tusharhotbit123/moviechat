import { describe, expect, it } from 'vitest';
import { Intent, type QueryAnalysisResult } from '@/interfaces/query-understanding';
import type { RetrievalEngineResult } from '@/interfaces/retrieval';
import {
  GroundedResponseStream,
  GroundingPolicy,
} from '@/services/chat/generation';

const analysis = (
  task: QueryAnalysisResult['task'],
): QueryAnalysisResult => ({
  intent: task === 'MOVIE_RECOMMENDATION' ? Intent.RECOMMENDATION : Intent.MOVIE_FACT,
  task,
  emotion: 'neutral',
  sentiment: 'NEUTRAL',
  entities: [],
  constraints: {},
  retrievalStrategy: 'HYBRID',
  intentConfidence: 1,
  emotionConfidence: 1,
  deterministicConfidence: 1,
  overallConfidence: 1,
  confidence: 1,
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
    expect(GroundingPolicy.evaluate(
      analysis('RAG_QUESTION'),
      retrieval([{ id: '1', source: 'catalog', score: 0.2, text: 'A fact.' }], 0.2),
    )).toEqual({ allowed: false, reason: 'low-confidence' });
  });

  it('requires at least two supported candidates for recommendations', () => {
    const result = retrieval([{
      id: '1',
      movieId: 'movie-1',
      movieTitle: 'Arrival',
      source: 'catalog',
      score: 0.9,
      text: 'Arrival is a science-fiction drama.',
    }]);

    expect(GroundingPolicy.evaluate(analysis('MOVIE_RECOMMENDATION'), result)).toEqual({
      allowed: false,
      reason: 'insufficient-chunks',
    });
  });

  it('drops unsupported titles and facts before they become visible', () => {
    const evidence = retrieval([
      {
        id: '1',
        movieId: 'movie-1',
        movieTitle: 'Arrival',
        source: 'catalog',
        score: 0.95,
        text: 'Arrival is a 2016 science-fiction drama about language.',
      },
      {
        id: '2',
        movieId: 'movie-2',
        movieTitle: 'Interstellar',
        source: 'catalog',
        score: 0.9,
        text: 'Interstellar is a 2014 science-fiction drama about space travel.',
      },
    ]);
    const state = GroundedResponseStream.create(
      analysis('MOVIE_RECOMMENDATION'),
      evidence,
    );

    const visible = [
      ...GroundedResponseStream.push(
        state,
        'Arrival is a 2016 science-fiction drama about language. ',
      ),
      ...GroundedResponseStream.push(
        state,
        'Blade Runner 2049 is the strongest choice. ',
      ),
      ...GroundedResponseStream.finish(state),
    ].join('');

    expect(visible).toBe('Arrival is a 2016 science-fiction drama about language. ');
    expect(GroundedResponseStream.response(state)).toBe(visible);
  });
});
