import {
  Intent,
  queryPlanShapeSchema,
  queryPlanSchema,
  type Operation,
  type QueryPlan,
  type RetrievalStrategy,
} from '@/interfaces/query-understanding';

export interface QueryPlanValidationIssue {
  path: string;
  message: string;
}

export class QueryPlanValidationError extends Error {
  declare readonly issues: QueryPlanValidationIssue[];
}

const normalized = (value: string): string => value.trim().toLocaleLowerCase();
const unique = (values: string[]): string[] => {
  const entities = new Map<string, string>();
  for (const value of values.map((entity) => entity.trim()).filter(Boolean)) {
    if (!entities.has(normalized(value))) entities.set(normalized(value), value);
  }

  return [...entities.values()];
};
const validationError = (issues: QueryPlanValidationIssue[]): QueryPlanValidationError =>
  Object.assign(
    new QueryPlanValidationError(`Invalid QueryPlan: ${issues.map(({ path, message }) =>
      `${path || 'plan'} ${message}`).join('; ')}`),
    { name: 'QueryPlanValidationError', issues },
  );
const operationFilters = (operations: Operation[]): Record<string, unknown> =>
  Object.assign({}, ...operations
    .filter((operation): operation is Extract<Operation, { type: 'METADATA_FILTER' }> =>
      operation.type === 'METADATA_FILTER')
    .map(({ type: _type, ...filters }) => filters));

const strategyFor = (plan: QueryPlan): RetrievalStrategy => {
  if (plan.intent === Intent.GENERAL_CHAT || plan.intent === Intent.CLARIFICATION) return 'NONE';
  if (plan.intent === Intent.COMPARISON) return 'COMPARISON';
  if (plan.intent === Intent.SECTION_QUERY) return 'SECTION';
  if ([
    Intent.MOVIE_FACT,
    Intent.ENTITY_INFO,
    Intent.SIMILAR_MOVIES,
    Intent.EXPLANATION,
    Intent.WHY_QUESTION,
    Intent.HOW_QUESTION,
    Intent.OPINION,
  ].includes(plan.intent)) return 'HYBRID';
  if ([Intent.RECOMMENDATION, Intent.LIST_RECOMMENDATION].includes(plan.intent))
    return plan.executionPlan.operations.some(({ type }) => type === 'VECTOR_SEARCH')
      ? 'HYBRID' : 'CATALOG';
  if (plan.executionPlan.operations.some(({ type }) =>
    type === 'COUNT' || type === 'GROUP_BY')) return 'AGGREGATE';
  if (plan.executionPlan.operations.some(({ type }) => type === 'VECTOR_SEARCH')) return 'HYBRID';

  return 'CATALOG';
};

const canonicalOperations = (plan: QueryPlan, entities: string[]): Operation[] => {
  if (plan.intent === Intent.GENERAL_CHAT || plan.intent === Intent.CLARIFICATION) return [];
  let operations = [...plan.executionPlan.operations];
  const entityScoped = [
    Intent.MOVIE_FACT,
    Intent.ENTITY_INFO,
    Intent.SECTION_QUERY,
    Intent.COMPARISON,
    Intent.SIMILAR_MOVIES,
    Intent.EXPLANATION,
    Intent.WHY_QUESTION,
    Intent.HOW_QUESTION,
    Intent.OPINION,
  ].includes(plan.intent);
  if (entityScoped) {
    const nonEntity = operations.filter(({ type }) => type !== 'ENTITY_LOOKUP');
    operations = [
      ...entities.map((entity) => ({ type: 'ENTITY_LOOKUP' as const, entity })),
      ...nonEntity,
    ];
  }
  const requiresVector = [
    Intent.MOVIE_FACT,
    Intent.ENTITY_INFO,
    Intent.SECTION_QUERY,
    Intent.COMPARISON,
    Intent.SIMILAR_MOVIES,
    Intent.EXPLANATION,
    Intent.WHY_QUESTION,
    Intent.HOW_QUESTION,
    Intent.OPINION,
  ].includes(plan.intent);
  if (requiresVector && !operations.some(({ type }) => type === 'VECTOR_SEARCH'))
    operations.push({ type: 'VECTOR_SEARCH' });
  const firstVector = operations.findIndex(({ type }) => type === 'VECTOR_SEARCH');
  if (firstVector >= 0)
    operations = [
      ...operations.filter(({ type }) => type === 'ENTITY_LOOKUP'),
      ...operations.filter(({ type }) => type !== 'ENTITY_LOOKUP'
        && type !== 'VECTOR_SEARCH'),
      { type: 'VECTOR_SEARCH' },
    ];

  return operations;
};

export class QueryPlanValidator {
  static normalize(value: QueryPlan): QueryPlan {
    const entities = value.intent === Intent.GENERAL_CHAT ? [] : unique(value.entities);
    const operations = canonicalOperations(value, entities);
    const filters = operationFilters(operations);
    const planningOnlyFilterKeys = new Set([
      'excludeSpoilers',
      'followUpAction',
      'relationship',
    ]);
    const planningOnlyFilters = Object.fromEntries(
      Object.entries(value.filters)
        .filter(([key]) => planningOnlyFilterKeys.has(key)),
    );
    const normalizedPlan: QueryPlan = {
      ...value,
      entities,
      filters: {
        ...planningOnlyFilters,
        ...filters,
      } as QueryPlan['filters'],
      section: value.intent === Intent.SECTION_QUERY
        ? value.section?.trim().toLocaleLowerCase() ?? null
        : null,
      needsClarification: value.intent === Intent.CLARIFICATION,
      retrievalStrategy: strategyFor({ ...value, entities, executionPlan: { operations } }),
      rewrittenQuery: value.rewrittenQuery.trim(),
      executionPlan: { operations },
    };

    return QueryPlanValidator.validate(normalizedPlan);
  }

  static validate(value: unknown): QueryPlan {
    const parsed = queryPlanSchema.safeParse(value);
    if (parsed.success) return parsed.data;

    throw validationError(parsed.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    })));
  }

  static fromUnknown(value: unknown): QueryPlan {
    const shape = queryPlanShapeSchema.safeParse(value);
    if (!shape.success)
      throw validationError(shape.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })));

    return QueryPlanValidator.normalize(shape.data);
  }
}
