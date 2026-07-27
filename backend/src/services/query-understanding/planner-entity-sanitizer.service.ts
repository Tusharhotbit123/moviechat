import { Intent, type QueryPlan } from '@/interfaces/query-understanding';

const IMPERATIVE_VERBS = [
  'explain',
  'give',
  'provide',
  'summarize',
  'tell',
  'walk',
] as const;

const normalized = (value: string): string =>
  value.trim().toLocaleLowerCase();

export class PlannerEntitySanitizer {
  static sanitize(plan: QueryPlan, query: string): QueryPlan {
    if (plan.intent === Intent.GENERAL_CHAT || plan.intent === Intent.CLARIFICATION)
      return plan;
    const trimmedQuery = query.trim();
    const leadingImperative = IMPERATIVE_VERBS.find((verb) =>
      new RegExp(`^${verb}\\b\\s+`, 'i').test(trimmedQuery));
    if (!leadingImperative) return plan;
    const entities = plan.entities.filter((entity) =>
      normalized(entity) !== leadingImperative);
    if (entities.length === plan.entities.length) return plan;

    return {
      ...plan,
      entities,
      executionPlan: {
        operations: plan.executionPlan.operations.filter((operation) =>
          operation.type !== 'ENTITY_LOOKUP'
          || normalized(operation.entity) !== leadingImperative),
      },
    };
  }
}
