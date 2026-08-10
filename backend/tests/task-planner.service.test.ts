import { describe, expect, it } from 'vitest';
import {
  Intent,
  queryPlanSchema,
  type QueryAnalysisResult,
} from '@/interfaces/query-understanding';
import { QueryPreprocessingService } from '@/services/chat/preprocessing';
import { TaskPlanner } from '@/services/chat/query-understanding';

const query = QueryPreprocessingService.process('Compare Arrival and Contact');

const analysis = (
  overrides: Partial<QueryAnalysisResult> = {},
): QueryAnalysisResult => ({
  intent: Intent.MOVIE_FACT,
  task: 'RAG_QUESTION',
  emotion: 'neutral',
  sentiment: 'NEUTRAL',
  entities: [],
  constraints: {},
  retrievalStrategy: 'HYBRID',
  intentConfidence: 0.9,
  emotionConfidence: 0.9,
  deterministicConfidence: 0.9,
  overallConfidence: 0.9,
  confidence: 0.9,
  ...overrides,
});

describe('TaskPlanner', () => {
  it.each([
    analysis({ intent: Intent.GENERAL_CHAT, task: 'GREETING', retrievalStrategy: 'NONE' }),
    analysis({
      intent: Intent.CLARIFICATION,
      task: 'FOLLOW_UP_CONVERSATION',
      retrievalStrategy: 'MEMORY',
    }),
    analysis({
      intent: Intent.COMPARISON,
      task: 'MOVIE_COMPARISON',
      entities: [
        { type: 'MOVIE', value: 'Arrival', normalizedValue: 'Arrival', confidence: 1 },
        { type: 'MOVIE', value: 'Contact', normalizedValue: 'Contact', confidence: 1 },
      ],
      retrievalStrategy: 'HYBRID',
    }),
    analysis({ intent: Intent.SECTION_QUERY, retrievalStrategy: 'HYBRID' }),
    analysis({
      intent: Intent.DISCOVERY,
      task: 'DATABASE_STATISTICS',
      constraints: { genre: ['Drama'] },
      retrievalStrategy: 'KEYWORD',
    }),
    analysis({
      intent: Intent.ENTITY_INFO,
      task: 'METADATA_QUERY',
      entities: [
        { type: 'MOVIE', value: 'Arrival', normalizedValue: 'Arrival', confidence: 1 },
      ],
      retrievalStrategy: 'EXACT_ENTITY',
    }),
  ])('constructs a schema-compatible deterministic plan for %#', (result) => {
    const plan = TaskPlanner.plan(query, result);

    expect(queryPlanSchema.safeParse(plan).success).toBe(true);
    expect(Object.isFrozen(plan)).toBe(true);
    expect(Object.isFrozen(plan.executionPlan.operations)).toBe(true);
  });

  it('preserves analysis decisions and compatibility filters', () => {
    const result = analysis({
      intent: Intent.RECOMMENDATION,
      task: 'MOVIE_RECOMMENDATION',
      constraints: { genre: ['Science Fiction'], count: 3 },
    });
    const plan = TaskPlanner.plan(query, result);

    expect(plan).toMatchObject({
      intent: Intent.RECOMMENDATION,
      filters: { genre: ['Science Fiction'], count: 3 },
      retrievalStrategy: 'HYBRID',
      needsClarification: false,
      executionPlan: { operations: [{ type: 'VECTOR_SEARCH' }] },
    });
  });
});
