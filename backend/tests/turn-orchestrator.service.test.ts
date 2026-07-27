import { afterEach, describe, expect, it, vi } from 'vitest';
import { Intent, type QueryPlan } from '@/interfaces/query-understanding';
import { GENERATION_FAILURE_RESPONSE, TurnOrchestrator } from '@/services/chat';
import { ConversationStateService } from '@/services/conversations';
import { ExecutionEngine } from '@/services/execution';
import { QueryUnderstandingService } from '@/services/query-understanding';

const moviePlan: QueryPlan = {
  intent: Intent.MOVIE_FACT,
  entities: ['Interstellar'],
  section: null,
  filters: {},
  retrievalStrategy: 'HYBRID',
  needsClarification: false,
  rewrittenQuery: 'Interstellar',
  executionPlan: {
    operations: [
      { type: 'ENTITY_LOOKUP', entity: 'Interstellar' },
      { type: 'VECTOR_SEARCH' },
    ],
  },
};

const input = () => ({
  query: 'Tell me about Interstellar',
  history: [],
  state: ConversationStateService.empty(),
});

const successfulExecution = () => ({
  structuredData: {
    movies: [{ id: 'interstellar', title: 'Interstellar' }],
  },
  documents: [{
    id: 'chunk',
    documentId: 'document',
    title: 'Interstellar',
    content: 'Interstellar is a science-fiction film directed by Christopher Nolan.',
    sourceUri: 'wikipedia:interstellar',
    score: 0.9,
    metadata: {},
  }],
  metadata: {},
  evidence: {
    items: [{
      source: 'wikipedia',
      movieId: 'interstellar',
      section: 'SUMMARY',
      score: 0.9,
      confidence: 0.9,
      text: 'Interstellar is a science-fiction film directed by Christopher Nolan.',
      metadata: {},
      provenance: {
        title: 'Interstellar',
        wikipediaUrl: 'wikipedia:interstellar',
        chunkId: 'chunk',
        documentId: 'document',
        retrievalScore: 0.9,
      },
    }],
    confidence: 0.9,
    structuredData: {},
    metadata: {},
  },
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('TurnOrchestrator', () => {
  it('returns a typed planning failure without executing retrieval', async () => {
    vi.spyOn(QueryUnderstandingService, 'understand').mockRejectedValue(
      new Error('planner unavailable'),
    );
    const execute = vi.spyOn(ExecutionEngine, 'executeGraph');

    const result = await TurnOrchestrator.run(input());

    expect(result.status).toBe('PLANNING_FAILURE');
    expect(result.plan).toBeNull();
    expect(result.stateAfter).toEqual(result.stateBefore);
    expect(execute).not.toHaveBeenCalled();
  });

  it('maps aggregate entity failure to NO_ENTITY_MATCH and updates state once', async () => {
    vi.spyOn(QueryUnderstandingService, 'understand').mockResolvedValue(moviePlan);
    vi.spyOn(ExecutionEngine, 'executeGraph').mockResolvedValue({
      structuredData: {
        movies: [],
        entityResolutions: [{
          requestedEntity: 'Interstellar',
          resolved: false,
          needsClarification: false,
        }],
      },
      documents: [],
      metadata: { entityResolutionStatus: 'NO_ENTITY_MATCH' },
    });

    const result = await TurnOrchestrator.run(input(), {
      generate: async () => 'I could not find that movie.',
    });

    expect(result.status).toBe('NO_ENTITY_MATCH');
    expect(result.sources).toEqual([]);
    expect(result.stateAfter.turnIndex).toBe(1);
    expect(result.stateAfter.lastQueryPlan).toEqual(moviePlan);
  });

  it('does not call generation when retrieval has insufficient evidence', async () => {
    vi.spyOn(QueryUnderstandingService, 'understand').mockResolvedValue(moviePlan);
    vi.spyOn(ExecutionEngine, 'executeGraph').mockResolvedValue({
      structuredData: {
        movies: [{ id: 'interstellar', title: 'Interstellar' }],
      },
      documents: [],
      metadata: {},
      evidence: { items: [], confidence: 0, structuredData: {}, metadata: {} },
    });
    const generate = vi.fn(async () => 'should not run');

    const result = await TurnOrchestrator.run(input(), { generate });

    expect(result.status).toBe('INSUFFICIENT_EVIDENCE');
    expect(generate).not.toHaveBeenCalled();
    expect(result.stateAfter.lastEvidenceSections).toEqual([]);
  });

  it('persists deterministic movie state after a successful movie fact response', async () => {
    vi.spyOn(QueryUnderstandingService, 'understand').mockResolvedValue(moviePlan);
    vi.spyOn(ExecutionEngine, 'executeGraph').mockResolvedValue(successfulExecution());

    const result = await TurnOrchestrator.run(input(), {
      generate: async () => 'Interstellar is a Christopher Nolan science-fiction film.',
    });

    expect(result.status).toBe('SUCCESS');
    expect(result.stateAfter).toMatchObject({
      activeMovie: 'Interstellar',
      activeEntities: ['Interstellar'],
      activeTopic: 'GENERAL',
      lastEvidenceSections: ['SUMMARY'],
      lastQueryPlan: moviePlan,
    });
  });

  it('preserves deterministic movie state when answer generation fails', async () => {
    vi.spyOn(QueryUnderstandingService, 'understand').mockResolvedValue(moviePlan);
    vi.spyOn(ExecutionEngine, 'executeGraph').mockResolvedValue(successfulExecution());

    const result = await TurnOrchestrator.run(input(), {
      generate: async () => {
        throw new Error('provider timeout');
      },
    });

    expect(result.status).toBe('GENERATION_FAILURE');
    expect(result.answer).toBe(GENERATION_FAILURE_RESPONSE);
    expect(result.error).toBe('provider timeout');
    expect(result.stateAfter).toMatchObject({
      activeMovie: 'Interstellar',
      activeEntities: ['Interstellar'],
      lastEvidenceSections: ['SUMMARY'],
      lastQueryPlan: moviePlan,
    });
    expect(result.stateAfter.lastAssistantMovies).toEqual([]);
  });

  it('does not fabricate recommendation state when recommendation generation fails', async () => {
    const recommendationPlan: QueryPlan = {
      intent: Intent.RECOMMENDATION,
      entities: [],
      section: null,
      filters: {},
      retrievalStrategy: 'HYBRID',
      needsClarification: false,
      rewrittenQuery: 'Recommend thoughtful science fiction',
      executionPlan: { operations: [{ type: 'VECTOR_SEARCH' }] },
    };
    const state = {
      ...ConversationStateService.empty(),
      lastRecommendation: ['Arrival'],
      lastRecommendationTurn: 0,
    };
    vi.spyOn(QueryUnderstandingService, 'understand')
      .mockResolvedValue(recommendationPlan);
    vi.spyOn(ExecutionEngine, 'executeGraph').mockResolvedValue(successfulExecution());

    const result = await TurnOrchestrator.run(
      { ...input(), state },
      {
        generate: async () => {
          throw new Error('rate limited');
        },
      },
    );

    expect(result.status).toBe('GENERATION_FAILURE');
    expect(result.answer).toBe(GENERATION_FAILURE_RESPONSE);
    expect(result.error).toBe('rate limited');
    expect(result.stateAfter.activeMovie).toBe('Interstellar');
    expect(result.stateAfter.lastRecommendation).toEqual(['Arrival']);
    expect(result.stateAfter.lastAssistantMovies).toEqual([]);
  });

  it('does not commit deterministic state when retrieval fails', async () => {
    vi.spyOn(QueryUnderstandingService, 'understand').mockResolvedValue(moviePlan);
    vi.spyOn(ExecutionEngine, 'executeGraph').mockRejectedValue(
      new Error('vector store unavailable'),
    );
    const initial = input();

    const result = await TurnOrchestrator.run(initial);

    expect(result.status).toBe('RETRIEVAL_FAILURE');
    expect(result.stateAfter).toEqual(initial.state);
  });
});
