import { describe, expect, it } from 'vitest';
import { Intent, movieQueryIrSchema } from '@/interfaces/query-understanding';
import { ConversationStateService } from '@/services/conversations';
import {
  QueryPlannerService,
  SemanticIntentEngine,
} from '@/services/query-understanding';

describe('SemanticIntentEngine', () => {
  it('preserves resolved text while interpreting number words and genres', () => {
    const ir = SemanticIntentEngine.analyze('  Recommend top ten sci fi movies!!!  ');

    expect(ir.originalQuery).toBe('  Recommend top ten sci fi movies!!!  ');
    expect(ir.normalizedQuery).toBe('Recommend top ten sci fi movies!!!');
    expect(ir.task).toBe('LIST_RECOMMENDATION');
    expect(ir.constraints).toMatchObject({
      count: 10,
      genre: ['Science Fiction'],
    });
    expect(movieQueryIrSchema.parse(ir)).toEqual(ir);
  });

  it('separates property lookup from movie entities', () => {
    const ir = SemanticIntentEngine.analyze('What was the budget of Interstellar?');

    expect(ir).toMatchObject({
      task: 'PROPERTY_LOOKUP',
      property: 'BUDGET',
      section: 'budget',
      primaryEntity: {
        type: 'MOVIE',
        normalizedValue: 'Interstellar',
      },
      conversation: { dependency: 'INDEPENDENT' },
    });
  });

  it('resolves a pronoun into a standalone follow-up IR', () => {
    const state = {
      ...ConversationStateService.empty(),
      activeMovie: 'Interstellar',
      activeEntities: ['Interstellar'],
    };
    const ir = SemanticIntentEngine.analyze('Who directed it?', state);

    expect(ir).toMatchObject({
      task: 'PROPERTY_LOOKUP',
      property: 'DIRECTOR',
      conversation: {
        dependency: 'FOLLOW_UP',
        resolvedReferences: ['Interstellar'],
      },
      normalizedQuery: 'Who directed Interstellar?',
    });
  });

  it('marks an explicit replacement as a topic shift', () => {
    const state = {
      ...ConversationStateService.empty(),
      activeMovie: 'Arrival',
      activeEntities: ['Arrival'],
    };
    const ir = SemanticIntentEngine.analyze('Explain Interstellar', state);

    expect(ir.task).toBe('EXPLANATION');
    expect(ir.primaryEntity?.normalizedValue).toBe('Interstellar');
    expect(ir.conversation.dependency).toBe('TOPIC_SHIFT');
  });

  it('extracts typed people, constraints, and relationships', () => {
    const ir = SemanticIntentEngine.analyze('Best Nolan Science Fiction movies');

    expect(ir.primaryEntity).toBeNull();
    expect(ir.secondaryEntities).toContainEqual(
      expect.objectContaining({
        type: 'DIRECTOR',
        normalizedValue: 'Christopher Nolan',
      }),
    );
    expect(ir.constraints).toMatchObject({
      director: 'Christopher Nolan',
      genre: ['Science Fiction'],
    });
    expect(ir.relationships).toEqual(expect.arrayContaining([
      expect.objectContaining({
        relation: 'directed_by',
        object: 'compat:director:christopher-nolan',
      }),
      expect.objectContaining({
        relation: 'belongs_to_genre',
        object: 'compat:genre:science-fiction',
      }),
    ]));
  });

  it('extracts ranges and semantic recommendation preferences', () => {
    const ir = SemanticIntentEngine.analyze(
      'Recommend family friendly horror movies after 2010 under 2 hours with a happy ending',
    );

    expect(ir.constraints).toMatchObject({
      year: { gte: 2011 },
      runtime: { lt: 120 },
      audience: 'FAMILY',
      ending: 'HAPPY',
      genre: ['Horror'],
    });
  });

  it.each([
    ['Movies like Interstellar', 'SIMILAR_MOVIES'],
    ['Compare Arrival and Contact', 'COMPARISON'],
    ['Rank Christopher Nolan movies', 'RANKING'],
    ['Summarize Memento', 'SUMMARY'],
    ['Analyze the themes of Arrival', 'ANALYSIS'],
    ['Why did the ending of Arrival work?', 'SECTION_QUERY'],
  ] as const)('classifies %s as %s', (query, task) => {
    expect(SemanticIntentEngine.analyze(query).task).toBe(task);
  });

  it('clarifies unresolved conversational references instead of guessing', () => {
    const ir = SemanticIntentEngine.analyze(
      'Who directed it?',
      ConversationStateService.empty(),
    );

    expect(ir.task).toBe('CLARIFICATION');
    expect(ir.conversation.dependency).toBe('CLARIFICATION');
    expect(ir.confidence).toBeLessThan(0.55);
  });

  it('compiles MovieQueryIR without making the planner parse raw text', () => {
    const ir = SemanticIntentEngine.analyze('Recommend top 10 Science Fiction movies');
    const plan = QueryPlannerService.planIr(ir);

    expect(plan).toMatchObject({
      intent: Intent.LIST_RECOMMENDATION,
      entities: [],
      filters: { genre: ['Science Fiction'] },
      retrievalStrategy: 'HYBRID',
    });
    expect(plan.executionPlan.operations).toEqual([
      { type: 'METADATA_FILTER', genre: ['Science Fiction'] },
      { type: 'SORT', field: 'popularity', direction: 'desc' },
      { type: 'LIMIT', limit: 10 },
      { type: 'VECTOR_SEARCH' },
    ]);
  });
});
