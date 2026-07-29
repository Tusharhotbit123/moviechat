import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryPlannerError } from '@/exceptions';
import type { LLMGateway } from '@/interfaces/llm';
import { LLMFactory } from '@/services/llm';
import { ConversationStateService } from '@/services/conversations';
import type { ConversationState } from '@/interfaces/conversations';
import {
  HeuristicRouterService,
  Intent,
  QueryPlannerService,
  QueryUnderstandingService,
  PlannerPromptRenderer,
  queryPlanSchema,
} from '@/services/query-understanding';

const validPlan = {
  intent: Intent.MOVIE_FACT,
  entities: ['Arrival'],
  section: null,
  filters: {},
  retrievalStrategy: 'HYBRID' as const,
  needsClarification: false,
  rewrittenQuery: 'Arrival director',
  executionPlan: {
    operations: [
      { type: 'ENTITY_LOOKUP' as const, entity: 'Arrival' },
      { type: 'VECTOR_SEARCH' as const },
    ],
  },
};

const plannerResponse = (content: string) => ({
  content,
  usage: { promptTokens: 100, completionTokens: 40, totalTokens: 140 },
});

const usePlannerProvider = (jsonChat: LLMGateway['jsonChat']) =>
  vi.spyOn(LLMFactory, 'getPlannerGateway').mockReturnValue({
    model: 'test-planner',
    jsonChat,
    plannerModel: 'test-planner',
  } as unknown as LLMGateway);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('QueryUnderstandingService', () => {
  it.each([
    ['hello!', Intent.GENERAL_CHAT],
    ['Compare Arrival vs Contact', Intent.COMPARISON],
    ['Recommend a cerebral sci-fi film', Intent.RECOMMENDATION],
    ['List all movies from 1999', Intent.DISCOVERY],
    ['How many movies are in the catalog?', Intent.DISCOVERY],
    ['Horror movies under 2 hours', Intent.DISCOVERY],
    ['Who composed the score for Interstellar?', Intent.SECTION_QUERY],
    ['What about the other one?', Intent.CLARIFICATION],
  ] as const)('routes obvious query %j without calling the planner', async (query, intent) => {
    const planner = vi.spyOn(QueryPlannerService, 'plan');

    const plan = await QueryUnderstandingService.understand(query);

    expect(plan.intent).toBe(intent);
    expect(planner).not.toHaveBeenCalled();
  });

  it('uses MovieQueryIR planning when deterministic semantics are decisive', async () => {
    const legacyPlanner = vi.spyOn(QueryPlannerService, 'plan');

    await expect(QueryUnderstandingService.understand('Who directed Arrival?'))
      .resolves.toMatchObject({
        intent: Intent.SECTION_QUERY,
        entities: ['Arrival'],
        section: 'director',
        retrievalStrategy: 'SECTION',
      });
    expect(legacyPlanner).not.toHaveBeenCalled();
  });
});

describe('QueryPlannerService', () => {
  it('uses the injected Groq planner provider and validates the plan', async () => {
    const request = vi.fn().mockResolvedValue(plannerResponse(JSON.stringify(validPlan)));
    usePlannerProvider(request);

    await expect(QueryPlannerService.plan('Who directed Arrival?')).resolves.toEqual(validPlan);
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      maxTokens: 500,
      timeoutMs: 10_000,
    }));
    const plannerRequest = request.mock.calls[0]?.[0] as Parameters<LLMGateway['jsonChat']>[0];
    const sent = plannerRequest.messages[0]?.content;
    expect(sent).toContain('User Query:\nWho directed Arrival?');
    expect(sent).not.toMatch(/\{\{[^{}]+\}\}/);
  });

  it('renders serialized conversation history into the final planner prompt', async () => {
    const request = vi.fn().mockResolvedValue(plannerResponse(JSON.stringify(validPlan)));
    usePlannerProvider(request);

    await QueryPlannerService.plan('What about its director?', [{ role: 'user', content: 'Tell me about Arrival' }]);

    const plannerRequest = request.mock.calls[0]?.[0] as Parameters<LLMGateway['jsonChat']>[0];
    const prompt = plannerRequest.messages[0]?.content;
    expect(prompt).toContain('Tell me about Arrival');
    expect(prompt).toContain('What about its director?');
    expect(prompt).not.toMatch(/\{\{[^{}]+\}\}/);
  });

  it('renders ConversationState so the planner can preserve an active ending topic', async () => {
    const endingPlan = { ...validPlan, intent: Intent.SECTION_QUERY, entities: ['The Matrix'], section: 'ending', retrievalStrategy: 'SECTION' as const, rewrittenQuery: 'Is the ending of The Matrix good?', executionPlan: { operations: [{ type: 'ENTITY_LOOKUP' as const, entity: 'The Matrix' }, { type: 'VECTOR_SEARCH' as const }] } };
    const request = vi.fn().mockResolvedValue(plannerResponse(JSON.stringify(endingPlan)));
    usePlannerProvider(request);
    const state: ConversationState = { ...ConversationStateService.empty(), activeMovie: 'The Matrix', activeEntities: ['The Matrix'], activeTopic: 'ENDING', lastEvidenceSections: ['PLOT', 'THEMES'] };

    await expect(QueryPlannerService.plan('So it is good?', [{ role: 'user', content: 'Does it have a happy ending?' }], ConversationStateService.summarize(state))).resolves.toEqual(endingPlan);

    const plannerRequest = request.mock.calls[0]?.[0] as Parameters<LLMGateway['jsonChat']>[0];
    const prompt = plannerRequest.messages[0]?.content;
    expect(prompt).toContain('"activeMovie":"The Matrix"');
    expect(prompt).toContain('"activeTopic":"ENDING"');
    expect(prompt).toContain('So it is good?');
    expect(prompt).not.toMatch(/\{\{[^{}]+\}\}/);
  });

  it('retries malformed JSON once and accepts the second valid response', async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(plannerResponse('not-json'))
      .mockResolvedValueOnce(plannerResponse(JSON.stringify(validPlan)));
    usePlannerProvider(request);

    await expect(QueryPlannerService.plan('Who directed Arrival?')).resolves.toEqual(validPlan);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('clarifies genuinely ambiguous requests after repeated malformed JSON', async () => {
    const request = vi.fn(async () => plannerResponse('{"intent":"MOVIE_FACT"}'));
    usePlannerProvider(request);

    await expect(QueryPlannerService.plan('What about that one?')).resolves.toMatchObject({
      intent: Intent.CLARIFICATION,
      needsClarification: true,
      retrievalStrategy: 'NONE',
      rewrittenQuery: 'What about that one?',
    });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('uses a minimal retrieval plan for a clear request after planner failure', async () => {
    usePlannerProvider(async () => {
      throw new QueryPlannerError('PLANNER_HTTP_ERROR', 'bad request', false);
    });

    await expect(QueryPlannerService.plan('Who directed Arrival?')).resolves.toMatchObject({
      intent: Intent.MOVIE_FACT,
      needsClarification: false,
      retrievalStrategy: 'HYBRID',
      rewrittenQuery: 'Who directed Arrival?',
    });
  });

  it('uses active movie and ending topic when planner fails on a vague follow-up', async () => {
    usePlannerProvider(async () => {
      throw new QueryPlannerError('PLANNER_HTTP_ERROR', 'bad request', false);
    });
    const state: ConversationState = { ...ConversationStateService.empty(), activeMovie: 'The Matrix', activeEntities: ['The Matrix'], activeTopic: 'ENDING', lastEvidenceSections: ['PLOT', 'THEMES'] };

    await expect(QueryPlannerService.plan('So it is good?', [], state)).resolves.toMatchObject({
      intent: Intent.SECTION_QUERY,
      entities: ['The Matrix'],
      section: 'ending',
      executionPlan: { operations: [{ type: 'ENTITY_LOOKUP', entity: 'The Matrix' }, { type: 'VECTOR_SEARCH' }] },
    });
  });

  it('normalizes a contradictory GENERAL_CHAT retrieval plan to the active ending topic', async () => {
    const contradictory = { ...validPlan, intent: Intent.GENERAL_CHAT, entities: ['The Matrix'], section: null, retrievalStrategy: 'NONE' as const, rewrittenQuery: 'So it is good?', executionPlan: { operations: [{ type: 'ENTITY_LOOKUP' as const, entity: 'The Matrix' }, { type: 'VECTOR_SEARCH' as const }] } };
    usePlannerProvider(async () => plannerResponse(JSON.stringify(contradictory)));
    const state: ConversationState = { ...ConversationStateService.empty(), activeMovie: 'The Matrix', activeEntities: ['The Matrix'], activeTopic: 'ENDING', lastEvidenceSections: ['PLOT', 'THEMES'] };

    await expect(QueryPlannerService.plan('So it is good?', [], state)).resolves.toMatchObject({ intent: Intent.SECTION_QUERY, section: 'ending', retrievalStrategy: 'SECTION' });
  });

  it('normalizes SECTION_QUERY retrieval strategy before strict validation', async () => {
    const director = { ...validPlan, intent: Intent.SECTION_QUERY, entities: ['The Matrix'], section: 'director', retrievalStrategy: 'NONE', rewrittenQuery: 'Who directed The Matrix?', executionPlan: { operations: [{ type: 'ENTITY_LOOKUP', entity: 'The Matrix' }, { type: 'VECTOR_SEARCH' }] } };
    usePlannerProvider(async () => plannerResponse(JSON.stringify(director)));

    await expect(QueryPlannerService.plan('Who directed it?')).resolves.toMatchObject({ intent: Intent.SECTION_QUERY, section: 'director', retrievalStrategy: 'SECTION' });
  });

  it('uses the explicit soundtrack topic when planner output is malformed', async () => {
    usePlannerProvider(async () => plannerResponse('not-json'));
    const state: ConversationState = { ...ConversationStateService.empty(), activeMovie: 'The Matrix', activeEntities: ['The Matrix'], activeTopic: 'ENDING', lastEvidenceSections: ['PLOT', 'THEMES'] };

    await expect(QueryPlannerService.plan('What about the soundtrack?', [], state)).resolves.toMatchObject({ entities: ['The Matrix'], section: 'soundtrack', retrievalStrategy: 'SECTION' });
  });

  it('resolves active state in MovieQueryIR before structured planning', async () => {
    const planner = vi.spyOn(QueryPlannerService, 'plan');
    const state: ConversationState = { ...ConversationStateService.empty(), activeMovie: 'The Matrix', activeEntities: ['The Matrix'] };

    await expect(QueryUnderstandingService.understand('Who directed it?', [], state))
      .resolves.toMatchObject({
        intent: Intent.SECTION_QUERY,
        entities: ['The Matrix'],
        section: 'director',
      rewrittenQuery: 'Who directed The Matrix?',
      });
    expect(planner).not.toHaveBeenCalled();
  });

  it('retries a transient provider failure', async () => {
    const request = vi
      .fn()
      .mockRejectedValueOnce(
        new QueryPlannerError('PLANNER_HTTP_ERROR', 'temporarily unavailable', true),
      )
      .mockResolvedValueOnce(plannerResponse(JSON.stringify(validPlan)));
    usePlannerProvider(request);

    await expect(QueryPlannerService.plan('Who directed Arrival?')).resolves.toEqual(validPlan);
    expect(request).toHaveBeenCalledTimes(2);
  });
});

describe('PlannerPromptRenderer', () => {
  const template = 'Conversation:\n{{conversation}}\nUser Query:\n{{query}}';

  it('replaces query and conversation placeholders', () => {
    expect(PlannerPromptRenderer.render(template, { query: 'Explain Arrival', conversation: [{ role: 'user', content: 'Hello' }] })).toBe('Conversation:\n[{"role":"user","content":"Hello"}]\nUser Query:\nExplain Arrival');
  });

  it('substitutes an empty string for unavailable conversation', () => {
    expect(PlannerPromptRenderer.render(template, { query: 'Explain Arrival' })).toBe('Conversation:\n\nUser Query:\nExplain Arrival');
  });

  it('injects private query-understanding instructions without changing the output schema', () => {
    const rendered = PlannerPromptRenderer.render(
      '{{queryUnderstandingInstructions}}\nUser Query:\n{{query}}',
      { query: 'What about its director?' },
    );

    expect(rendered).toContain('decide whether the current query is independent');
    expect(rendered).toContain('Inherit prior entities only when the query depends on them');
    expect(rendered).toContain('infer what the user is actually trying to accomplish');
    expect(rendered).toContain('distinguish identifiable domain entities from descriptive language');
    expect(rendered).toContain('decide whether external movie evidence is needed');
    expect(rendered).toContain('Never turn a preference or conversational phrase into an entity');
    expect(rendered).toContain('Output ONLY the existing structured JSON object.');
    expect(rendered).not.toContain('{{queryUnderstandingInstructions}}');
  });

  it('rejects any unresolved placeholder', () => {
    expect(() => PlannerPromptRenderer.render(`${template}\n{{unknown}}`, { query: 'Arrival', conversation: '' })).toThrow(/Unresolved planner prompt placeholder/);
  });
});

describe('HeuristicRouterService', () => {
  it('does not claim an uncertain movie question', () => {
    expect(HeuristicRouterService.route('Tell me something about that movie')).toBeNull();
  });

  it('defers sorting and grouping requests to the execution planner', () => {
    expect(
      HeuristicRouterService.route('Show Nolan movies after 2010 sorted by IMDb rating'),
    ).toBeNull();
  });

  it('extracts an explicit movie entity for an obvious section query', () => {
    expect(HeuristicRouterService.route('Who composed the score for Interstellar?')).toMatchObject({
      intent: Intent.SECTION_QUERY,
      entities: ['Interstellar'],
      section: 'score',
      retrievalStrategy: 'SECTION',
    });
  });

  it('uses only CATALOG_SCAN for a complete catalog request', () => {
    expect(HeuristicRouterService.route('Show every movie')).toMatchObject({
      intent: Intent.DISCOVERY,
      executionPlan: { operations: [{ type: 'CATALOG_SCAN' }] },
    });
  });

  it('defers a franchise-constrained list to the planner instead of scanning the full catalog', () => {
    expect(
      HeuristicRouterService.route('List all the Lord of the Rings movies'),
    ).toBeNull();
  });

  it('builds structured filter and count operations without vector search', () => {
    const plan = HeuristicRouterService.route('How many Nolan movies are there?');

    expect(plan?.executionPlan.operations).toEqual([
      { type: 'METADATA_FILTER', director: 'Nolan' },
      { type: 'COUNT' },
    ]);
    expect(plan?.executionPlan.operations).not.toContainEqual({ type: 'VECTOR_SEARCH' });
  });

  it('uses catalog candidates before semantic discovery', () => {
    expect(HeuristicRouterService.route('Find Nolan movies about dreams')?.executionPlan.operations).toEqual([
      { type: 'METADATA_FILTER', director: 'Nolan' },
      { type: 'VECTOR_SEARCH' },
    ]);
  });

  it('routes a lowercase movie summary through entity lookup and scoped vector retrieval', () => {
    expect(HeuristicRouterService.route('hey can you share a detailed summary of the movie interstellar')).toMatchObject({
      intent: Intent.SECTION_QUERY,
      entities: ['interstellar'],
      section: 'summary',
      executionPlan: { operations: [{ type: 'ENTITY_LOOKUP', entity: 'interstellar' }, { type: 'VECTOR_SEARCH' }] },
    });
  });

  it('routes a contextualized ending question to plot evidence', () => {
    expect(HeuristicRouterService.route('is the ending happy? for the movie interstellar')).toMatchObject({
      intent: Intent.SECTION_QUERY,
      entities: ['interstellar'],
      section: 'ending',
      executionPlan: { operations: [{ type: 'ENTITY_LOOKUP', entity: 'interstellar' }, { type: 'VECTOR_SEARCH' }] },
    });
  });

  it('does not confuse a subjective "like most" question with a catalog aggregate', () => {
    expect(HeuristicRouterService.route('yes what did you like the most about the movie interstellar')).toMatchObject({
      intent: Intent.MOVIE_FACT,
      entities: ['interstellar'],
      retrievalStrategy: 'HYBRID',
      executionPlan: { operations: [{ type: 'ENTITY_LOOKUP', entity: 'interstellar' }, { type: 'VECTOR_SEARCH' }] },
    });
  });
});

describe('QueryPlan execution schema', () => {
  it('accepts a multi-operation execution plan', () => {
    expect(() =>
      queryPlanSchema.parse({
        ...validPlan,
        intent: Intent.SECTION_QUERY,
        section: 'ending',
        retrievalStrategy: 'SECTION',
        executionPlan: {
          operations: [
            { type: 'ENTITY_LOOKUP', entity: 'Arrival' },
            { type: 'VECTOR_SEARCH' },
          ],
        },
      }),
    ).not.toThrow();
  });

  it('rejects vector search in a catalog execution plan', () => {
    expect(() =>
      queryPlanSchema.parse({
        ...validPlan,
        intent: Intent.DISCOVERY,
        retrievalStrategy: 'CATALOG',
        executionPlan: {
          operations: [{ type: 'CATALOG_SCAN' }, { type: 'VECTOR_SEARCH' }],
        },
      }),
    ).toThrow(/cannot use VECTOR_SEARCH/);
  });
});
