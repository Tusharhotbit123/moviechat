import type { ExecutionResult, Executor } from '@/interfaces/execution';
import type { QueryPlan } from '@/interfaces/query-understanding';
import { logger } from '@/logger';
import { emptyExecutionResult, mergeExecutionResults } from './execution-result.js';
import { CatalogExecutor, HybridExecutor, VectorExecutor } from './executors/index.js';
import type { Reranker } from '@/interfaces/evidence';
import { ContextBuilder, EmbeddingReranker, EvidenceAggregator, HeuristicReranker } from '@/services/retrieval';
import { RetrievalCacheService } from '@/services/cache';
import { env } from '@/config';

const defaultExecutors = (): Executor[] => [HybridExecutor, CatalogExecutor, VectorExecutor];
const defaultReranker = (): Reranker => env.NODE_ENV === 'test' ? HeuristicReranker : EmbeddingReranker;

export class ExecutionEngine {
  private static executors: Executor[] = defaultExecutors();
  private static reranker: Reranker = defaultReranker();

  static async execute(plan: QueryPlan): Promise<ExecutionResult> {
    const startedAt = performance.now();
    const cached = await RetrievalCacheService.get<ExecutionResult>('execution', plan);
    if (cached) return cached;
    let accumulated = emptyExecutionResult();
    const handledOperationIndexes = new Set<number>();

    for (const [operationIndex, operation] of plan.executionPlan.operations.entries()) {
      if (handledOperationIndexes.has(operationIndex)) continue;
      const executor = ExecutionEngine.executors.find((candidate) => candidate.supports(operation));
      if (!executor) throw new Error(`No executor supports operation ${operation.type}`);
      logger.debug({ executor: executor.id, operation: operation.type }, 'Executing query operation');
      const operationStartedAt = performance.now();
      const result = await executor.execute(operation, {
        plan,
        operationIndex,
        accumulated,
        handledOperationIndexes,
      });
      accumulated = mergeExecutionResults(accumulated, result);
      const latencyMs = Math.round(performance.now() - operationStartedAt);
      accumulated.metadata = { ...accumulated.metadata, [`${executor.id}LatencyMs`]: latencyMs };
      handledOperationIndexes.add(operationIndex);
    }
    const evidence = EvidenceAggregator.aggregate(accumulated);
    const rerankerStartedAt = performance.now();
    evidence.items = await ExecutionEngine.reranker.rerank(plan.rewrittenQuery, evidence.items);
    const rerankerLatencyMs = Math.round(performance.now() - rerankerStartedAt);
    const context = ContextBuilder.build(evidence.items);
    const executionLatencyMs = Math.round(performance.now() - startedAt);
    accumulated = {
      ...accumulated,
      documents: context.documents,
      evidence,
      context,
      metadata: {
        ...accumulated.metadata,
        executionLatencyMs,
        rerankerLatencyMs,
        retrievedChunks: evidence.metadata.inputItems,
        finalEvidenceItems: context.evidence.length,
        contextSize: context.characterCount,
        tokenCount: context.estimatedTokenCount,
        retrievalStrategy: plan.retrievalStrategy,
        executionPlan: plan.executionPlan,
        reranker: ExecutionEngine.reranker.id,
      },
    };
    logger.info(accumulated.metadata, 'Retrieval execution completed');
    await RetrievalCacheService.set('execution', plan, accumulated);

    return accumulated;
  }

  static useExecutors(executors: Executor[]): void {
    ExecutionEngine.executors = [...executors];
  }

  static resetExecutors(): void {
    ExecutionEngine.executors = defaultExecutors();
  }

  static useReranker(reranker: Reranker): void {
    ExecutionEngine.reranker = reranker;
  }

  static resetReranker(): void {
    ExecutionEngine.reranker = defaultReranker();
  }
}
