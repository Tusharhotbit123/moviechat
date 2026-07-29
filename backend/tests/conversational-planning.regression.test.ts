import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConversationState } from '@/interfaces/conversations';
import type { ExecutionResult } from '@/interfaces/execution';
import type { LLMGateway } from '@/interfaces/llm';
import { Intent, queryPlanSchema, type QueryPlan } from '@/interfaces/query-understanding';
import { ConversationStateService } from '@/services/conversations';
import { LLMFactory } from '@/services/llm';
import { QueryPlannerService, QueryUnderstandingService } from '@/services/query-understanding';

const response = (plan: QueryPlan) => ({
  content: JSON.stringify(plan),
  usage: { promptTokens: 100, completionTokens: 40, totalTokens: 140 },
});

const usePlan = (plan: QueryPlan) => {
  const request = vi.fn<LLMGateway['jsonChat']>().mockResolvedValue(response(plan));
  vi.spyOn(LLMFactory, 'getPlannerGateway').mockReturnValue({
    model: 'test-planner',
    jsonChat: request,
    plannerModel: 'test-planner',
  } as unknown as LLMGateway);

  return request;
};

const execution = (...titles: string[]): ExecutionResult => ({
  structuredData: { movies: titles.map((title, index) => ({ id: `movie-${index}`, title })) },
  documents: titles.map((title, index) => ({
    id: `chunk-${index}`,
    documentId: `document-${index}`,
    title,
    content: `${title} evidence`,
    sourceUri: `wikipedia:${index}`,
    score: 0.8,
    metadata: { movieId: `movie-${index}`, section: 'Reception' },
  })),
  metadata: {},
});

const recommendationPlan: QueryPlan = {
  intent: Intent.RECOMMENDATION,
  entities: [],
  section: null,
  filters: {},
  retrievalStrategy: 'CATALOG',
  needsClarification: false,
  rewrittenQuery: 'Recommend a thoughtful sci-fi movie',
  executionPlan: { operations: [{ type: 'VECTOR_SEARCH' }] },
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('conversational planning regressions', () => {
  it('persists every grounded recommendation and resolves a why follow-up from state', async () => {
    const state = ConversationStateService.updateAfterResponse(
      ConversationStateService.empty(),
      recommendationPlan,
      'I recommend Contact and Arrival.',
      execution('Arrival', 'Contact', 'Interstellar'),
      {
        answer: 'I recommend Contact and Arrival.',
        mentionedMovieIds: ['movie-1', 'movie-0'],
        recommendedMovieIds: ['movie-1', 'movie-0'],
        citations: ['chunk-1', 'chunk-0'],
        confidence: 1,
      },
    );
    expect(state).toMatchObject({
      activeMovie: 'Contact',
      activeEntities: ['Contact', 'Arrival'],
      lastRecommendation: ['Contact', 'Arrival'],
      lastAssistantMovies: ['Contact', 'Arrival'],
    });
    const followUp: QueryPlan = {
      intent: Intent.MOVIE_FACT,
      entities: ['Contact', 'Arrival'],
      section: null,
      filters: {},
      retrievalStrategy: 'HYBRID',
      needsClarification: false,
      rewrittenQuery: 'Why were Contact and Arrival recommended?',
      executionPlan: {
        operations: [
          { type: 'ENTITY_LOOKUP', entity: 'Contact' },
          { type: 'ENTITY_LOOKUP', entity: 'Arrival' },
          { type: 'VECTOR_SEARCH' },
        ],
      },
    };
    const request = usePlan(followUp);

    await expect(QueryPlannerService.plan(
      'Why did you choose that?',
      [{ role: 'assistant', content: 'I recommend Contact and Arrival.' }],
      state,
    )).resolves.toEqual(followUp);
    const prompt = request.mock.calls[0]?.[0].messages[0]?.content;
    expect(prompt).toContain('"lastRecommendation":["Contact","Arrival"]');
    expect(prompt).toContain('"lastAssistantMovies":["Contact","Arrival"]');
  });

  it('lets a current evaluation request override an earlier themes topic', async () => {
    const state: ConversationState = {
      ...ConversationStateService.empty(),
      activeMovie: 'Interstellar',
      activeEntities: ['Interstellar'],
      activeTopic: 'THEMES',
      lastEvidenceSections: ['THEMES', 'PLOT'],
    };
    const evaluationPlan: QueryPlan = {
      intent: Intent.SECTION_QUERY,
      entities: ['Interstellar'],
      section: 'quality',
      filters: {},
      retrievalStrategy: 'SECTION',
      needsClarification: false,
      rewrittenQuery: 'Is Interstellar worth recommending?',
      executionPlan: {
        operations: [
          { type: 'ENTITY_LOOKUP', entity: 'Interstellar' },
          { type: 'VECTOR_SEARCH' },
        ],
      },
    };
    usePlan(evaluationPlan);

    await expect(QueryPlannerService.plan('Would you recommend it?', [], state))
      .resolves.toEqual(evaluationPlan);
  });

  it('merges a resolved movie reference with an explicitly named comparison movie', async () => {
    const state: ConversationState = {
      ...ConversationStateService.empty(),
      activeMovie: 'The Lord of the Rings: The Fellowship of the Ring',
      activeEntities: ['The Lord of the Rings: The Fellowship of the Ring'],
    };
    const plannerPlan: QueryPlan = {
      intent: Intent.COMPARISON,
      entities: ['Interstellar'],
      section: null,
      filters: {},
      retrievalStrategy: 'COMPARISON',
      needsClarification: false,
      rewrittenQuery: 'Compare Fellowship of the Ring and Interstellar',
      executionPlan: {
        operations: [
          { type: 'ENTITY_LOOKUP', entity: 'Interstellar' },
          { type: 'VECTOR_SEARCH' },
        ],
      },
    };
    usePlan(plannerPlan);

    const result = await QueryPlannerService.plan(
      'Compare this movie with Interstellar',
      [],
      state,
      {
        detected: true,
        ambiguous: false,
        entities: ['The Lord of the Rings: The Fellowship of the Ring'],
        source: 'ACTIVE_MOVIE',
      },
    );

    expect(result).toMatchObject({
      intent: Intent.COMPARISON,
      entities: [
        'The Lord of the Rings: The Fellowship of the Ring',
        'Interstellar',
      ],
      retrievalStrategy: 'COMPARISON',
    });
    expect(result.executionPlan.operations).toEqual([
      {
        type: 'ENTITY_LOOKUP',
        entity: 'The Lord of the Rings: The Fellowship of the Ring',
      },
      { type: 'ENTITY_LOOKUP', entity: 'Interstellar' },
      { type: 'VECTOR_SEARCH' },
    ]);
  });

  it('routes an assistant-introduced movie list through state-aware comparison planning', async () => {
    const discoveryPlan: QueryPlan = {
      intent: Intent.DISCOVERY,
      entities: [],
      section: null,
      filters: {},
      retrievalStrategy: 'CATALOG',
      needsClarification: false,
      rewrittenQuery: 'sci-fi movies',
      executionPlan: { operations: [{ type: 'CATALOG_SCAN' }] },
    };
    const state = ConversationStateService.updateAfterResponse(
      ConversationStateService.empty(),
      discoveryPlan,
      'Try Blade Runner, Minority Report, and Inception.',
      execution('Blade Runner', 'Inception', 'Minority Report', 'Arrival'),
      {
        answer: 'Try Blade Runner, Minority Report, and Inception.',
        mentionedMovieIds: ['movie-0', 'movie-2', 'movie-1'],
        recommendedMovieIds: [],
        citations: ['chunk-0', 'chunk-2', 'chunk-1'],
        confidence: 1,
      },
    );
    expect(state.lastAssistantMovies).toEqual(['Blade Runner', 'Minority Report', 'Inception']);
    const comparisonPlan: QueryPlan = {
      intent: Intent.COMPARISON,
      entities: ['Blade Runner', 'Minority Report', 'Inception'],
      section: null,
      filters: {},
      retrievalStrategy: 'COMPARISON',
      needsClarification: false,
      rewrittenQuery: 'Compare the quality of Blade Runner, Minority Report, and Inception.',
      executionPlan: {
        operations: [
          { type: 'ENTITY_LOOKUP', entity: 'Blade Runner' },
          { type: 'ENTITY_LOOKUP', entity: 'Minority Report' },
          { type: 'ENTITY_LOOKUP', entity: 'Inception' },
          { type: 'VECTOR_SEARCH' },
        ],
      },
    };
    const planner = vi.spyOn(QueryPlannerService, 'plan').mockResolvedValue(comparisonPlan);

    await expect(QueryUnderstandingService.understand(
      'How would you rate them?',
      [{ role: 'assistant', content: 'Try Blade Runner, Minority Report, and Inception.' }],
      state,
    )).resolves.toMatchObject(comparisonPlan);
    expect(planner).not.toHaveBeenCalled();
  });

  it('uses the ordered comparison set for a which-one follow-up', async () => {
    const comparisonPlan: QueryPlan = {
      intent: Intent.COMPARISON,
      entities: ['Interstellar', 'Arrival'],
      section: null,
      filters: {},
      retrievalStrategy: 'COMPARISON',
      needsClarification: false,
      rewrittenQuery: 'Compare Interstellar and Arrival.',
      executionPlan: {
        operations: [
          { type: 'ENTITY_LOOKUP', entity: 'Interstellar' },
          { type: 'ENTITY_LOOKUP', entity: 'Arrival' },
          { type: 'VECTOR_SEARCH' },
        ],
      },
    };
    const state = ConversationStateService.updateAfterResponse(
      ConversationStateService.empty(),
      comparisonPlan,
      'Interstellar is broader in scale, while Arrival is more intimate.',
      execution('Interstellar', 'Arrival'),
    );
    expect(state.lastComparedMovies).toEqual(['Interstellar', 'Arrival']);
    const followUp = {
      ...comparisonPlan,
      section: null,
      rewrittenQuery: 'Which is better, Interstellar or Arrival?',
    };
    const request = usePlan(followUp);

    await expect(QueryPlannerService.plan('Which one is better?', [], state))
      .resolves.toEqual(followUp);
    expect(request.mock.calls[0]?.[0].messages[0]?.content)
      .toContain('"lastComparedMovies":["Interstellar","Arrival"]');
  });

  it('rejects vector plans that do not resolve every emitted movie first', () => {
    expect(() => queryPlanSchema.parse({
      intent: Intent.COMPARISON,
      entities: ['Interstellar', 'Arrival'],
      section: null,
      filters: {},
      retrievalStrategy: 'COMPARISON',
      needsClarification: false,
      rewrittenQuery: 'Compare Interstellar and Arrival',
      executionPlan: {
        operations: [
          { type: 'ENTITY_LOOKUP', entity: 'Interstellar' },
          { type: 'VECTOR_SEARCH' },
        ],
      },
    })).toThrow(/arrival/i);
  });
});
