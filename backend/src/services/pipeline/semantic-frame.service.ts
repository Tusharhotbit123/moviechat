import { Intent, type Operation, type QueryPlan } from '@/interfaces/query-understanding';
import type { SemanticFrame } from '@/interfaces/pipeline';

export class SemanticFrameService {
  static fromLegacyPlan(plan: QueryPlan): SemanticFrame {
    const operations = plan.executionPlan.operations;
    const group = operations.find((operation): operation is Extract<Operation, { type: 'GROUP_BY' }> =>
      operation.type === 'GROUP_BY');
    const sort = operations.find((operation): operation is Extract<Operation, { type: 'SORT' }> =>
      operation.type === 'SORT');

    return {
      intent: plan.intent,
      requestedEntities: [...plan.entities],
      requestedEvidence: plan.section ? [plan.section] : [],
      constraints: (() => {
        const limit = operations.find((operation): operation is Extract<Operation, { type: 'LIMIT' }> =>
          operation.type === 'LIMIT')?.limit;

        return { filters: { ...plan.filters }, ...(limit !== undefined ? { limit } : {}) };
      })(),
      comparisonTargets: plan.intent === Intent.COMPARISON ? [...plan.entities] : [],
      followUpReferences: [],
      aggregation: operations.some(({ type }) => type === 'COUNT')
        ? { type: 'COUNT' }
        : group ? { type: 'GROUP_BY', field: group.field } : null,
      sorting: sort ? { field: sort.field, direction: sort.direction } : null,
      needsClarification: plan.needsClarification,
      rewrittenQuery: plan.rewrittenQuery,
    };
  }
}
