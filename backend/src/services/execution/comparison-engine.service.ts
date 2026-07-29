import type { ExecutionResult } from '@/interfaces/execution';
import { Intent, type QueryPlan } from '@/interfaces/query-understanding';
import { logger } from '@/logger';
import {
  ExecutionGraphBuilder,
  LogicalPlanBuilder,
  LogicalPlanValidator,
  PhysicalPlanValidator,
  QueryOptimizer,
  SemanticFrameService,
} from '@/services/pipeline';
import { ExecutionEngine } from './execution-engine.service.js';

export class ComparisonEngine {
  static async execute(plan: QueryPlan): Promise<ExecutionResult> {
    if (plan.intent !== Intent.COMPARISON)
      throw new Error('Comparison Engine requires a COMPARISON plan');
    const frame = SemanticFrameService.fromLegacyPlan(plan);
    const logical = LogicalPlanValidator.validate(LogicalPlanBuilder.build(frame));
    const physical = PhysicalPlanValidator.validate(QueryOptimizer.optimize(logical, plan));
    const graph = ExecutionGraphBuilder.build(physical);
    logger.info({
      entities: plan.entities,
      executionPlan: physical.operations,
    }, 'Comparison Engine retrieving structured comparison context');
    const execution = await ExecutionEngine.executeGraph(graph, physical, plan);

    return {
      ...execution,
      metadata: {
        ...execution.metadata,
        capabilityEngine: 'COMPARISON',
        semanticFrame: frame,
        logicalPlan: logical,
        physicalPlan: physical,
        executionGraph: graph,
      },
    };
  }
}
