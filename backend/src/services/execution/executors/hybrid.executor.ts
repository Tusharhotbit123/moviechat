import type { ExecutionResult, Executor } from '@/interfaces/execution';
import { mergeExecutionResults } from '../execution-result.js';
import { CatalogExecutor } from './catalog.executor.js';
import { VectorExecutor } from './vector.executor.js';

export const createHybridExecutor = (
  catalogExecutor: Executor,
  vectorExecutor: Executor,
): Executor => ({
  id: 'hybrid',
  supports: (operation) => operation.type === 'ENTITY_LOOKUP' || operation.type === 'VECTOR_SEARCH',
  execute: async (operation, context) => {
    const startedAt = performance.now();
    if (operation.type === 'VECTOR_SEARCH') {
      const result = await vectorExecutor.execute(operation, context);

      return { ...result, metadata: { ...result.metadata, executor: 'hybrid', hybridLatencyMs: Math.round(performance.now() - startedAt) } };
    }
    let result: ExecutionResult = await catalogExecutor.execute(operation, context);
    const vectorOperations = context.plan.executionPlan.operations
      .map((candidate, index) => ({ candidate, index }))
      .filter(({ candidate, index }) =>
        candidate.type === 'VECTOR_SEARCH' && !context.handledOperationIndexes.has(index),
      );

    for (const { candidate, index } of vectorOperations) {
      const unresolvedLookupBeforeVector = context.plan.executionPlan.operations
        .slice(context.operationIndex + 1, index)
        .some((pending) => pending.type === 'ENTITY_LOOKUP');
      if (unresolvedLookupBeforeVector) continue;
      const vectorResult = await vectorExecutor.execute(candidate, {
        ...context,
        operationIndex: index,
        accumulated: mergeExecutionResults(context.accumulated, result),
      });
      result = mergeExecutionResults(result, vectorResult);
      context.handledOperationIndexes.add(index);
    }

    return {
      ...result,
      metadata: { ...result.metadata, executor: 'hybrid', hybridLatencyMs: Math.round(performance.now() - startedAt) },
    };
  },
});

export const HybridExecutor = createHybridExecutor(CatalogExecutor, VectorExecutor);
