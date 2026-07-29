import { Intent } from '@/interfaces/query-understanding';
import type { LogicalPlan, SemanticFrame } from '@/interfaces/pipeline';

export class LogicalPlanBuilder {
  static build(frame: SemanticFrame): LogicalPlan {
    const requirements: LogicalPlan['requirements'] = [
      ...frame.requestedEntities.map((entity, index) => ({
        id: `entity:${index}`,
        kind: 'ENTITY' as const,
        entity,
        required: true,
      })),
      ...frame.requestedEvidence.map((section, index) => ({
        id: `evidence:${index}`,
        kind: 'EVIDENCE' as const,
        section,
        required: true,
      })),
    ];
    if ([
      Intent.DISCOVERY,
      Intent.RECOMMENDATION,
      Intent.LIST_RECOMMENDATION,
      Intent.SIMILAR_MOVIES,
    ].includes(frame.intent))
      requirements.push({ id: 'catalog', kind: 'CATALOG', required: true });
    if (frame.aggregation)
      requirements.push({ id: 'aggregation', kind: 'AGGREGATION', required: true });

    return { frame, requirements };
  }
}

export class LogicalPlanValidator {
  static validate(plan: LogicalPlan): LogicalPlan {
    if (plan.frame.intent === Intent.COMPARISON
      && new Set(plan.frame.comparisonTargets.map((value) => value.toLowerCase())).size < 2)
      throw new Error('Comparison logical plans require at least two targets');
    if (plan.frame.needsClarification && plan.requirements.length)
      throw new Error('Clarification logical plans cannot contain requirements');

    return plan;
  }
}
