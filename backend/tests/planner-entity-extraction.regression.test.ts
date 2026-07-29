import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LLMGateway } from '@/interfaces/llm';
import { Intent, type QueryPlan } from '@/interfaces/query-understanding';
import { LLMFactory } from '@/services/llm';
import {
  PlannerEntitySanitizer,
  QueryPlannerService,
} from '@/services/query-understanding';

const providerResponse = (plan: QueryPlan) => ({
  content: JSON.stringify(plan),
  usage: {},
});

const emittedPlan = (
  query: string,
  title: string,
  verb: string,
  section: string | null,
): QueryPlan => ({
  intent: section ? Intent.SECTION_QUERY : Intent.MOVIE_FACT,
  entities: [title, verb],
  section,
  filters: {},
  retrievalStrategy: section ? 'SECTION' : 'HYBRID',
  needsClarification: false,
  rewrittenQuery: query,
  executionPlan: {
    operations: [
      { type: 'ENTITY_LOOKUP', entity: title },
      { type: 'ENTITY_LOOKUP', entity: verb },
      { type: 'VECTOR_SEARCH' },
    ],
  },
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('planner entity extraction', () => {
  it.each([
    ['Give me the themes of The Matrix', 'The Matrix', 'Give', 'themes'],
    ['Explain Interstellar', 'Interstellar', 'Explain', null],
    ['Summarize Memento', 'Memento', 'Summarize', null],
    ['Tell me about Her', 'Her', 'Tell', null],
  ] as const)(
    'removes a sentence-initial imperative from %s',
    async (query, title, verb, section) => {
      const request = vi.fn<LLMGateway['jsonChat']>()
        .mockResolvedValue(providerResponse(
          emittedPlan(query, title, verb, section),
        ));
      vi.spyOn(LLMFactory, 'getPlannerGateway').mockReturnValue({
        model: 'test-planner',
        jsonChat: request,
        plannerModel: 'test-planner',
      } as unknown as LLMGateway);

      const plan = await QueryPlannerService.plan(query);

      expect(plan.entities).toEqual([title]);
      expect(plan.executionPlan.operations).toEqual([
        { type: 'ENTITY_LOOKUP', entity: title },
        { type: 'VECTOR_SEARCH' },
      ]);
      const prompt = request.mock.calls[0]?.[0].messages[0]?.content;
      expect(prompt).toContain('instruction words or imperative verbs');
    },
  );

  it('preserves a command-like word inside a complete movie title', () => {
    const plan = emittedPlan(
      'Explain Walk the Line',
      'Walk the Line',
      'Explain',
      null,
    );

    expect(PlannerEntitySanitizer.sanitize(plan, 'Explain Walk the Line').entities)
      .toEqual(['Walk the Line']);
  });
});
