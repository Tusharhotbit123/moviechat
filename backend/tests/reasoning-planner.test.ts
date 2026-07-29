import { describe, expect, it, vi } from 'vitest';
import type {
  MovieQueryIR,
  MovieQueryTask,
  ReasoningInput,
  ReasoningPlan,
} from '@/interfaces/query-understanding';
import {
  DeterministicReasoningStrategy,
  ReasoningPlanner,
  reasoningInputFrom,
} from '@/services/query-understanding';

const context: ReasoningInput['conversationContext'] = {
  currentMovie: null,
  currentMovies: [],
  currentFranchise: null,
  currentPeople: [],
  currentRecommendationList: [],
  currentComparison: [],
  currentGenre: null,
  currentTopic: 'GENERAL_CHAT',
  previousSemanticFrame: null,
};

const irFor = (
  task: MovieQueryTask,
  query: string = task,
): MovieQueryIR => {
  const comparison = task === 'COMPARISON';
  const entityRequired = comparison || [
    'MOVIE_FACT', 'ENTITY_LOOKUP', 'PROPERTY_LOOKUP', 'SECTION_QUERY',
    'SIMILAR_MOVIES', 'EXPLANATION', 'WHY_QUESTION', 'HOW_QUESTION',
    'OPINION', 'SUMMARY', 'ANALYSIS',
  ].includes(task);
  const primaryEntity = entityRequired ? {
    type: 'MOVIE' as const,
    value: 'Arrival',
    normalizedValue: 'Arrival',
    confidence: 0.95,
  } : null;

  return {
    task,
    primaryEntity,
    secondaryEntities: comparison ? [{
      type: 'MOVIE',
      value: 'Contact',
      normalizedValue: 'Contact',
      confidence: 0.95,
    }] : [],
    property: task === 'PROPERTY_LOOKUP' ? 'DIRECTOR' : null,
    section: task === 'SECTION_QUERY' ? 'ENDING' : null,
    constraints: {},
    relationships: [],
    conversation: {
      dependency: 'INDEPENDENT',
      resolvedReferences: [],
    },
    confidence: 0.95,
    originalQuery: query,
    normalizedQuery: query,
  };
};

const planJson = (overrides: Partial<ReasoningPlan> = {}): ReasoningPlan => ({
  goal: 'FACT_LOOKUP',
  reasoningType: 'DIRECT',
  confidence: 0.9,
  requiresRetrieval: true,
  requiresReasoning: false,
  answerStyle: 'SHORT',
  reasoningSteps: ['Resolve the movie', 'Read metadata'],
  requiredKnowledge: ['director'],
  entities: [{
    type: 'MOVIE',
    value: 'Arrival',
    normalizedValue: 'Arrival',
    confidence: 0.95,
  }],
  executionPlan: {
    executors: ['MetadataExecutor'],
    retrievalStrategy: 'METADATA',
  },
  ...overrides,
});

describe('ReasoningPlanner', () => {
  it.each([
    ['PROPERTY_LOOKUP', 'FACT_LOOKUP', 'DIRECT', 'SHORT', false, 'METADATA'],
    ['RECOMMENDATION', 'RECOMMEND', 'RECOMMENDATION', 'RANKING', true, 'CATALOG'],
    ['COMPARISON', 'COMPARE', 'COMPARATIVE', 'COMPARISON', true, 'HYBRID'],
    ['EXPLANATION', 'EXPLAIN', 'ANALYTICAL', 'DETAILED', true, 'HYBRID'],
    ['GENERAL_CHAT', 'FACT_LOOKUP', 'CONVERSATIONAL', 'SHORT', false, 'NONE'],
  ] as const)(
    'maps %s into a bounded reasoning strategy',
    (task, goal, reasoningType, answerStyle, requiresReasoning, retrievalStrategy) => {
      const plan = DeterministicReasoningStrategy.plan(
        reasoningInputFrom(irFor(task), context),
      );

      expect(plan).toMatchObject({
        goal,
        reasoningType,
        answerStyle,
        requiresReasoning,
        executionPlan: { retrievalStrategy },
      });
    },
  );

  it('recognizes preference choice follow-ups as ranking', () => {
    const ir = irFor('RECOMMENDATION', 'Which movie should I watch first?');
    ir.conversation.dependency = 'FOLLOW_UP';
    const plan = DeterministicReasoningStrategy.plan(
      reasoningInputFrom(ir, {
        ...context,
        currentRecommendationList: ['Arrival', 'Contact'],
        currentTopic: 'RECOMMENDATION',
      }),
    );

    expect(plan.goal).toBe('RANK');
    expect(plan.executionPlan.rankingStrategy).toContain('User Preference');
  });

  it('accepts valid LLM JSON and records tracing attributes', async () => {
    const generated = planJson();
    const span = {
      setAttribute: vi.fn(),
      recordException: vi.fn(),
      end: vi.fn(),
    };
    const result = await ReasoningPlanner.plan(
      reasoningInputFrom(irFor('ANALYSIS'), context),
      {
        generator: { generate: vi.fn(async () => JSON.stringify(generated)) },
        tracer: { startSpan: vi.fn(() => span) },
      },
    );

    expect(result).toEqual(generated);
    expect(span.setAttribute).toHaveBeenCalledWith('planner.mode', 'llm');
    expect(span.end).toHaveBeenCalledOnce();
  });

  it('falls back after one malformed output without retrying', async () => {
    const generate = vi.fn()
      .mockResolvedValueOnce('not-json')
      .mockResolvedValueOnce(JSON.stringify(planJson()));
    const input = reasoningInputFrom(irFor('ANALYSIS'), context);

    await expect(ReasoningPlanner.plan(
      input,
      { generator: { generate } },
    )).resolves.toEqual(DeterministicReasoningStrategy.plan(input));
    expect(generate).toHaveBeenCalledOnce();
  });

  it('falls back deterministically after one invalid response', async () => {
    const input = reasoningInputFrom(irFor('COMPARISON'), context);
    const result = await ReasoningPlanner.plan(input, {
      generator: { generate: vi.fn(async () => '{}') },
    });

    expect(result).toEqual(DeterministicReasoningStrategy.plan(input));
  });

  const tasks: MovieQueryTask[] = [
    'GENERAL_CHAT', 'MOVIE_FACT', 'ENTITY_LOOKUP', 'PROPERTY_LOOKUP',
    'SECTION_QUERY', 'RECOMMENDATION', 'LIST_RECOMMENDATION',
    'SIMILAR_MOVIES', 'DISCOVERY', 'COMPARISON', 'RANKING', 'EXPLANATION',
    'WHY_QUESTION', 'HOW_QUESTION', 'OPINION', 'SUMMARY', 'CLARIFICATION',
    'ANALYSIS',
  ];
  const scenarios = tasks.flatMap((task) =>
    Array.from({ length: 30 }, (_, index) => ({
      task,
      query: `${task.toLocaleLowerCase().replaceAll('_', ' ')} scenario ${index + 1}`,
    })));

  it.each(scenarios)(
    'produces schema-valid reasoning for $task: $query',
    ({ task, query }) => {
      const input = reasoningInputFrom(irFor(task, query), context);
      const plan = DeterministicReasoningStrategy.plan(input);

      expect(plan.confidence).toBeGreaterThanOrEqual(0);
      expect(plan.confidence).toBeLessThanOrEqual(1);
      expect(plan.reasoningSteps.length).toBeGreaterThan(0);
      expect(plan.requiredKnowledge.length).toBeGreaterThan(0);
      expect(plan.executionPlan.executors.length).toBeGreaterThan(0);
      expect(plan.entities).toEqual(input.entities);
    },
  );
});
