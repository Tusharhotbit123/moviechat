import type { ExecutionGraph, PhysicalPlan } from '@/interfaces/pipeline';

export class ExecutionGraphBuilder {
  static build(plan: PhysicalPlan): ExecutionGraph {
    const nodes = plan.operations.map((operation, index) => {
      const previous = index > 0 ? `operation:${index - 1}` : null;

      return {
        id: `operation:${index}`,
        operation,
        inputs: previous ? [`result:${index - 1}`] : [],
        outputs: [`result:${index}`],
        dependencies: previous ? [previous] : [],
      };
    });

    return { nodes };
  }
}
