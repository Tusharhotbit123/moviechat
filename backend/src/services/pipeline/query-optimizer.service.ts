import { Intent, type Operation, type QueryPlan, type RetrievalStrategy } from '@/interfaces/query-understanding';
import type { LogicalPlan, PhysicalPlan } from '@/interfaces/pipeline';

const uniqueOperations = (operations: Operation[]): Operation[] => {
  const seen = new Set<string>();

  return operations.filter((operation) => {
    const key = JSON.stringify(operation);
    if (seen.has(key)) return false;
    seen.add(key);

    return true;
  });
};

export class QueryOptimizer {
  static optimize(logicalPlan: LogicalPlan, legacy: QueryPlan): PhysicalPlan {
    const frame = logicalPlan.frame;
    let operations: Operation[] = [];
    if (!frame.needsClarification && frame.intent !== Intent.GENERAL_CHAT) {
      operations.push(...frame.requestedEntities.map((entity) => ({
        type: 'ENTITY_LOOKUP' as const,
        entity,
      })));
      const metadataKeys = new Set([
        'title', 'genre', 'language', 'year', 'runtime', 'director', 'actor',
        'country', 'certification', 'award', 'collection',
      ]);
      const metadataFilters = Object.fromEntries(
        Object.entries(frame.constraints.filters)
          .filter(([key]) => metadataKeys.has(key)),
      );
      const metadata = Object.keys(metadataFilters).length
        ? { type: 'METADATA_FILTER' as const, ...metadataFilters } as Operation
        : null;
      if (metadata) operations.push(metadata);
      if (frame.intent === Intent.DISCOVERY && !metadata)
        operations.push({ type: 'CATALOG_SCAN' });
      if ([Intent.RECOMMENDATION, Intent.LIST_RECOMMENDATION].includes(frame.intent)
        && frame.requestedEntities.length === 0
        && !metadata)
        operations.push({ type: 'CATALOG_SCAN' });
      if ([
        Intent.MOVIE_FACT,
        Intent.ENTITY_INFO,
        Intent.SECTION_QUERY,
        Intent.COMPARISON,
        Intent.SIMILAR_MOVIES,
        Intent.EXPLANATION,
        Intent.WHY_QUESTION,
        Intent.HOW_QUESTION,
        Intent.OPINION,
      ].includes(frame.intent)
        || ([Intent.RECOMMENDATION, Intent.LIST_RECOMMENDATION].includes(frame.intent)
          && (Boolean(metadata) || frame.requestedEntities.length > 0))
        || (frame.intent === Intent.DISCOVERY && metadata
          && legacy.executionPlan.operations.some(({ type }) => type === 'VECTOR_SEARCH')))
        operations.push({ type: 'VECTOR_SEARCH' });
      if (frame.aggregation?.type === 'COUNT') operations.push({ type: 'COUNT' });
      if (frame.aggregation?.type === 'GROUP_BY' && frame.aggregation.field)
        operations.push({ type: 'GROUP_BY', field: frame.aggregation.field as Extract<Operation, { type: 'GROUP_BY' }>['field'] });
      if (frame.sorting)
        operations.push({
          type: 'SORT',
          field: frame.sorting.field as Extract<Operation, { type: 'SORT' }>['field'],
          direction: frame.sorting.direction,
        });
      const limit = Math.min(frame.constraints.limit ?? 20, 50);
      if (frame.constraints.limit !== undefined)
        operations.push({ type: 'LIMIT', limit });
    }
    operations = uniqueOperations(operations);
    const cardinality = frame.requestedEntities.length
      || Math.min(frame.constraints.limit ?? 20, 50);
    const tokenCost = Math.min(cardinality * 750, 16_000);

    return {
      logicalPlan,
      strategy: QueryOptimizer.strategyFor(frame, operations),
      operations,
      estimates: {
        cardinality,
        resultSize: Math.min(cardinality, frame.constraints.limit ?? 20),
        tokenCost,
        expensive: cardinality > 50 || tokenCost > 12_000,
      },
    };
  }

  private static strategyFor(
    frame: LogicalPlan['frame'],
    operations: Operation[],
  ): RetrievalStrategy {
    if (frame.needsClarification || frame.intent === Intent.GENERAL_CHAT) return 'NONE';
    if (frame.intent === Intent.COMPARISON) return 'COMPARISON';
    if (frame.intent === Intent.SECTION_QUERY) return 'SECTION';
    if ([
      Intent.MOVIE_FACT,
      Intent.ENTITY_INFO,
      Intent.SIMILAR_MOVIES,
      Intent.EXPLANATION,
      Intent.WHY_QUESTION,
      Intent.HOW_QUESTION,
      Intent.OPINION,
    ].includes(frame.intent)) return 'HYBRID';
    if (frame.aggregation) return 'AGGREGATE';
    if ([Intent.RECOMMENDATION, Intent.LIST_RECOMMENDATION].includes(frame.intent))
      return operations.some(({ type }) => type === 'VECTOR_SEARCH')
        ? 'HYBRID' : 'CATALOG';
    if (operations.some(({ type }) => type === 'VECTOR_SEARCH')) return 'HYBRID';

    return 'CATALOG';
  }
}

export class PhysicalPlanValidator {
  static validate(plan: PhysicalPlan): PhysicalPlan {
    if (plan.estimates.cardinality > 50)
      throw new Error('Physical plan exceeds mandatory cardinality limit');
    const vectorCount = plan.operations.filter(({ type }) => type === 'VECTOR_SEARCH').length;
    if (vectorCount > 1) throw new Error('Physical plan contains redundant vector searches');
    const vectorIndex = plan.operations.findIndex(({ type }) => type === 'VECTOR_SEARCH');
    if (vectorIndex >= 0 && plan.operations.some((operation, index) =>
      operation.type === 'ENTITY_LOOKUP' && index > vectorIndex))
      throw new Error('Entity resolution must precede vector search');

    return plan;
  }
}
