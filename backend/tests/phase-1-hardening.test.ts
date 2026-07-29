import { describe, expect, it, vi } from 'vitest';
import { ConversationStateService } from '@/services/conversations';
import {
  ContextEntityResolutionEngine,
  EntityExtractionEngine,
  QueryPlannerService,
  QueryUnderstandingService,
  SemanticIntentEngine,
} from '@/services/query-understanding';
import type { ConversationState } from '@/interfaces/conversations';

const stateWith = (overrides: Partial<ConversationState>): ConversationState => ({
  ...ConversationStateService.empty(),
  ...overrides,
});

describe('Phase 1 clarification and context hardening', () => {
  it.each([
    ['Who directed it?', 'it'],
    ['What about its budget?', 'its'],
    ['What did they win?', 'they'],
    ['Tell me about this franchise', 'this franchise'],
    ['What about the sequel?', 'sequel'],
    ['What about the second one?', 'second one'],
  ])('short-circuits unresolved reference in %s before extraction', async (
    query,
    unresolved,
  ) => {
    const extraction = vi.spyOn(EntityExtractionEngine, 'extract');
    const plan = await QueryUnderstandingService.understand(
      query,
      [],
      ConversationStateService.empty(),
    );

    expect(plan).toMatchObject({
      intent: 'CLARIFICATION',
      entities: [],
      needsClarification: true,
      retrievalStrategy: 'NONE',
      rewrittenQuery: query,
      executionPlan: { operations: [] },
    });
    expect(extraction).not.toHaveBeenCalled();
    const context = ContextEntityResolutionEngine.resolve(
      query,
      ConversationStateService.empty(),
    );
    expect(context.unresolvedReferences?.join(' ').toLocaleLowerCase())
      .toContain(unresolved);
    expect(context.rewrittenQuery).toBe(query);
    extraction.mockRestore();
  });

  it.each([
    ['Who directed it?', 'Who directed Interstellar?'],
    ['What is its budget?', "What is Interstellar's budget?"],
    ['What about that movie?', 'What about Interstellar?'],
  ])('resolves singular movie follow-up %s', (query, rewrittenQuery) => {
    const result = ContextEntityResolutionEngine.resolve(
      query,
      stateWith({ activeMovie: 'Interstellar', activeEntities: ['Interstellar'] }),
    );

    expect(result.dependency).toBe('FOLLOW_UP');
    expect(result.resolvedEntities).toEqual(['Interstellar']);
    expect(result.rewrittenQuery).toBe(rewrittenQuery);
  });

  it('resolves plural recommendation references', () => {
    const result = ContextEntityResolutionEngine.resolve(
      'Which of them is shortest?',
      stateWith({
        lastRecommendation: ['Arrival', 'Interstellar', 'Contact'],
        lastRecommendationTurn: 4,
        turnIndex: 5,
      }),
    );

    expect(result.dependency).toBe('FOLLOW_UP');
    expect(result.resolvedEntities).toEqual([
      'Arrival', 'Interstellar', 'Contact',
    ]);
  });

  it.each([
    ['the first movie', 'Arrival'],
    ['the second one', 'Contact'],
  ])('resolves ordinal %s against the ordered recommendation list', (
    phrase,
    expected,
  ) => {
    const result = ContextEntityResolutionEngine.resolve(
      `Tell me about ${phrase}`,
      stateWith({
        lastRecommendation: ['Arrival', 'Contact'],
        lastRecommendationTurn: 2,
        turnIndex: 3,
      }),
    );

    expect(result.resolvedEntities).toEqual([expected]);
    expect(result.rewrittenQuery).toContain(expected);
  });

  it.each([
    ['What about the sequel?', 'SEQUEL', 'sequel to Dune'],
    ['What about the prequel?', 'PREQUEL', 'prequel to Dune'],
  ])('resolves %s against the active movie', (query, relationship, phrase) => {
    const state = stateWith({ activeMovie: 'Dune', activeEntities: ['Dune'] });
    const context = ContextEntityResolutionEngine.resolve(query, state);
    const ir = SemanticIntentEngine.analyze(query, state);

    expect(context.rewrittenQuery).toContain(phrase);
    expect(ir.constraints.relationship).toBe(relationship);
    expect(ir.relationships).toEqual(expect.arrayContaining([
      expect.objectContaining({
        relation: relationship === 'SEQUEL' ? 'sequel_of' : 'prequel_of',
      }),
    ]));
  });

  it.each([
    'Does Interstellar have a sequel?',
    'Is Prometheus a prequel to Alien?',
  ])('does not treat an explicit sequence query as an unresolved follow-up: %s', (
    query,
  ) => {
    const context = ContextEntityResolutionEngine.resolve(
      query,
      ConversationStateService.empty(),
    );

    expect(context.dependency).toBe('INDEPENDENT');
    expect(context.unresolvedReferences ?? []).toEqual([]);
  });

  it('resolves a franchise follow-up without turning it into a movie', () => {
    const state = stateWith({ activeFranchise: 'Harry Potter' });
    const ir = SemanticIntentEngine.analyze(
      'How many movies are in this franchise?',
      state,
    );

    expect(ir.conversation.dependency).toBe('FOLLOW_UP');
    expect(ir.linkedEntities).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'FRANCHISE', title: 'Harry Potter' }),
    ]));
    expect(ir.constraints.aggregate).toBe('COUNT');
  });
});

describe('Phase 1 semantic precedence and mixed intent', () => {
  it.each([
    ['Explain Interstellar', 'MOVIE'],
    ['List HP films', 'FRANCHISE'],
    ['Movies starring Leonardo DiCaprio', 'ACTOR'],
    ['Christopher Nolan movies', 'DIRECTOR'],
    ['Warner Bros movies', 'STUDIO'],
    ['Who played Neo?', 'CHARACTER'],
  ] as const)('propagates the %s entity type through IR and plan', (
    query,
    entityType,
  ) => {
    const ir = SemanticIntentEngine.analyze(query);
    const plan = QueryPlannerService.planIr(ir);

    expect(ir.linkedEntities).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: entityType }),
    ]));
    expect(plan.linkedEntities).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: entityType }),
    ]));
  });

  it.each([
    ['Explain the ending of Inception', 'SECTION_QUERY', 'ENDING', 'ending'],
    ['How much did Avatar make?', 'PROPERTY_LOOKUP', 'BOX_OFFICE', 'box office'],
    ['Who played Neo?', 'PROPERTY_LOOKUP', 'CHARACTER', 'characters'],
    ['Christopher Nolan movies', 'DISCOVERY', 'FILMOGRAPHY', 'cast'],
  ])('classifies %s by explicit domain', (
    query,
    task,
    property,
    section,
  ) => {
    const ir = SemanticIntentEngine.analyze(query);

    expect(ir.task).toBe(task);
    expect(ir.property).toBe(property);
    expect(ir.section).toBe(section);
  });

  it('keeps a character typed through semantic intent and IR', () => {
    const ir = SemanticIntentEngine.analyze('Who played Neo?');
    const plan = QueryPlannerService.planIr(ir);

    expect(ir.primaryEntity).toMatchObject({
      type: 'CHARACTER',
      normalizedValue: 'Neo',
    });
    expect(ir.relationships).toEqual(expect.arrayContaining([
      expect.objectContaining({ relation: 'portrayed_by' }),
    ]));
    expect(plan.linkedEntities).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'CHARACTER', title: 'Neo' }),
    ]));
  });

  it('keeps a director typed through filmography planning', () => {
    const ir = SemanticIntentEngine.analyze('Christopher Nolan movies');
    const plan = QueryPlannerService.planIr(ir);

    expect(ir.primaryEntity).toMatchObject({
      type: 'DIRECTOR',
      normalizedValue: 'Christopher Nolan',
    });
    expect(plan.filters.director).toBe('Christopher Nolan');
    expect(plan.linkedEntities).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: 'DIRECTOR',
        title: 'Christopher Nolan',
      }),
    ]));
  });

  it('preserves compare-then-recommend as comparison plus a follow-up action', () => {
    const ir = SemanticIntentEngine.analyze(
      'Compare Dune vs Foundation and recommend one',
    );
    const plan = QueryPlannerService.planIr(ir);

    expect(ir.task).toBe('COMPARISON');
    expect(ir.constraints.followUpAction).toBe('RECOMMEND');
    expect(plan.intent).toBe('COMPARISON');
    expect(plan.filters.followUpAction).toBe('RECOMMEND');
  });

  it('preserves list-then-explain without resolving local “them” as old context', () => {
    const query = 'List Harry Potter movies then explain them';
    const context = ContextEntityResolutionEngine.resolve(
      query,
      ConversationStateService.empty(),
    );
    const ir = SemanticIntentEngine.analyze(query);

    expect(context.dependency).toBe('INDEPENDENT');
    expect(ir.task).toBe('DISCOVERY');
    expect(ir.constraints.followUpAction).toBe('EXPLAIN');
    expect(ir.linkedEntities).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'FRANCHISE', title: 'Harry Potter' }),
    ]));
  });

  it('preserves plot and spoiler constraints together', () => {
    const ir = SemanticIntentEngine.analyze(
      'Explain the plot of Arrival without spoilers',
    );
    const plan = QueryPlannerService.planIr(ir);

    expect(ir.task).toBe('SECTION_QUERY');
    expect(ir.section).toBe('plot');
    expect(ir.constraints.excludeSpoilers).toBe(true);
    expect(plan.filters.excludeSpoilers).toBe(true);
  });

  it('preserves count and ranking operations together', () => {
    const ir = SemanticIntentEngine.analyze(
      'Count and rank Christopher Nolan movies',
    );
    const plan = QueryPlannerService.planIr(ir);

    expect(ir.task).toBe('RANKING');
    expect(ir.constraints).toMatchObject({
      aggregate: 'COUNT',
      followUpAction: 'RANK',
      director: 'Christopher Nolan',
    });
    expect(ir.linkedEntities?.some(({ type }) => type === 'MOVIE')).toBe(false);
    expect(plan.executionPlan.operations).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'METADATA_FILTER' }),
      { type: 'COUNT' },
      expect.objectContaining({ type: 'SORT' }),
    ]));
  });

  it('parses number-word runtime constraints', () => {
    const ir = SemanticIntentEngine.analyze(
      'Suggest a thriller under two hours',
    );

    expect(ir.constraints.runtime).toEqual({ lt: 120 });
  });
});
