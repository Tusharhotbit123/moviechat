import {
  queryPlanSchema,
  type Operation,
  type QueryAnalysisResult,
  type QueryPlan,
} from '@/interfaces/query-understanding';
import type { CanonicalQuery } from '@/services/chat/preprocessing';

const operations = (analysis: QueryAnalysisResult): Operation[] => {
  if (analysis.retrievalStrategy === 'NONE' || analysis.retrievalStrategy === 'MEMORY')
    return [];
  const entities = analysis.entities.map(({ normalizedValue }) => ({
    type: 'ENTITY_LOOKUP' as const,
    entity: normalizedValue,
  }));
  if (analysis.task === 'DATABASE_STATISTICS')
    return [...entities, { type: 'COUNT' }];
  if (analysis.retrievalStrategy === 'KEYWORD')
    return [...entities, { type: 'CATALOG_SCAN' }];

  return [...entities, { type: 'VECTOR_SEARCH' }];
};

const mutableConstraints = (
  constraints: QueryAnalysisResult['constraints'],
): QueryPlan['filters'] =>
  Object.fromEntries(
    Object.entries(constraints).map(([key, value]) => [
      key,
      Array.isArray(value) ? [...value as readonly string[]] : value,
    ]),
  ) as QueryPlan['filters'];

/**
 * Converts the one semantic decision into an executable compatibility plan.
 * It selects workflow operations only; it never inspects or reclassifies query text.
 */
export class TaskPlanner {
  static plan(
    query: CanonicalQuery,
    analysis: QueryAnalysisResult,
  ): QueryPlan {
    const plan = queryPlanSchema.parse({
      intent: analysis.intent,
      entities: analysis.entities.map(({ normalizedValue }) => normalizedValue),
      section: null,
      filters: mutableConstraints(analysis.constraints),
      retrievalStrategy: analysis.retrievalStrategy,
      needsClarification: analysis.task === 'FOLLOW_UP_CONVERSATION',
      rewrittenQuery: query.normalizedQuery,
      executionPlan: { operations: operations(analysis) },
    });

    return Object.freeze({
      ...plan,
      entities: Object.freeze([...plan.entities]),
      filters: Object.freeze({ ...plan.filters }),
      executionPlan: Object.freeze({
        operations: Object.freeze([...plan.executionPlan.operations]),
      }),
    }) as QueryPlan;
  }
}
