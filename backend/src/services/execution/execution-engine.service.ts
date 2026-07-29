import type { ExecutionResult, Executor } from '@/interfaces/execution';
import type { QueryPlan } from '@/interfaces/query-understanding';
import { logger } from '@/logger';
import { emptyExecutionResult, mergeExecutionResults } from './execution-result.js';
import { CatalogExecutor, HybridExecutor, VectorExecutor } from './executors/index.js';
import type { Reranker } from '@/interfaces/evidence';
import { ContextBuilder, EmbeddingReranker, EvidenceAggregator, HeuristicReranker } from '@/services/retrieval';
import { RetrievalCacheService } from '@/services/cache';
import { env } from '@/config';
import { QueryPlanValidator } from '@/services/query-understanding';
import type { ExecutionGraph, PhysicalPlan } from '@/interfaces/pipeline';

const defaultExecutors = (): Executor[] => [HybridExecutor, CatalogExecutor, VectorExecutor];
const defaultReranker = (): Reranker => env.NODE_ENV === 'test' ? HeuristicReranker : EmbeddingReranker;

export class ExecutionEngine {
  private static executors: Executor[] = defaultExecutors();
  private static reranker: Reranker = defaultReranker();

  static async execute(plan: QueryPlan): Promise<ExecutionResult> {
    plan = QueryPlanValidator.validate(plan);

    return ExecutionEngine.executeOperations(plan, plan.executionPlan.operations);
  }

  private static async executeOperations(
    plan: QueryPlan,
    operations: QueryPlan['executionPlan']['operations'],
  ): Promise<ExecutionResult> {
    const startedAt = performance.now();
    const cached = await RetrievalCacheService.get<ExecutionResult>('execution', plan);
    if (cached) return cached;
    let accumulated = emptyExecutionResult();
    const handledOperationIndexes = new Set<number>();
    const entityResolutions: Array<Record<string, unknown>> = [];
    for (const [operationIndex, operation] of operations.entries()) {
      const executor = operation.type === 'ENTITY_LOOKUP'
        ? ExecutionEngine.executors.find((candidate) =>
          candidate.id === 'catalog' && candidate.supports(operation))
          ?? ExecutionEngine.executors.find((candidate) => candidate.supports(operation))
        : ExecutionEngine.executors.find((candidate) => candidate.supports(operation));
      if (!executor) throw new Error(`No executor supports operation ${operation.type}`);
      logger.debug({ executor: executor.id, operation: operation.type }, 'Executing query operation');
      const operationStartedAt = performance.now();
      const operationPlan: QueryPlan = operation.type === 'ENTITY_LOOKUP'
        ? {
          ...plan,
          entities: [operation.entity],
          retrievalStrategy: 'HYBRID',
          executionPlan: { operations: [operation, { type: 'VECTOR_SEARCH' }] },
        }
        : plan;
      const result = await executor.execute(operation, {
        plan: operationPlan,
        operationIndex,
        accumulated: operation.type === 'ENTITY_LOOKUP'
          ? emptyExecutionResult() : accumulated,
        handledOperationIndexes,
      });
      if (operation.type === 'ENTITY_LOOKUP') {
        const resolution = result.structuredData.entityResolution;
        const movies = Array.isArray(result.structuredData.movies)
          ? result.structuredData.movies : [];
        entityResolutions.push(
          resolution && typeof resolution === 'object'
            ? { requestedEntity: operation.entity, ...resolution as Record<string, unknown> }
            : {
              requestedEntity: operation.entity,
              resolved: movies.length > 0,
              needsClarification: false,
            },
        );
        accumulated = mergeExecutionResults(accumulated, {
          ...result,
          documents: result.documents.filter(({ metadata }) =>
            !(metadata && typeof metadata === 'object'
              && (metadata as Record<string, unknown>).entityResolution === true)),
        });
        accumulated.structuredData.entityResolutions = entityResolutions;
        const failed = entityResolutions.filter(({ resolved }) => resolved !== true);
        if (failed.length) {
          const needsClarification = failed.some((resolution) =>
            resolution.needsClarification === true);
          accumulated.structuredData.movies = [];
          accumulated.metadata = {
            ...accumulated.metadata,
            entityResolutionStatus: needsClarification
              ? 'NEEDS_CLARIFICATION'
              : 'NO_ENTITY_MATCH',
          };

          return accumulated;
        }
      } else {
        const replacesCandidateScope = operation.type === 'SORT'
          || operation.type === 'LIMIT';
        accumulated = replacesCandidateScope
          ? {
            ...mergeExecutionResults(accumulated, result),
            structuredData: {
              ...accumulated.structuredData,
              ...result.structuredData,
            },
            documents: result.documents,
          }
          : mergeExecutionResults(accumulated, result);
      }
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
        executionPlan: { operations },
        reranker: ExecutionEngine.reranker.id,
      },
    };
    logger.info(accumulated.metadata, 'Retrieval execution completed');
    await RetrievalCacheService.set('execution', plan, accumulated);

    return accumulated;
  }

  static async executeGraph(
    graph: ExecutionGraph,
    physicalPlan: PhysicalPlan,
    legacyPlan: QueryPlan,
  ): Promise<ExecutionResult> {
    const graphOperations = graph.nodes.map(({ operation }) => operation);
    if (JSON.stringify(graphOperations) !== JSON.stringify(physicalPlan.operations))
      throw new Error('Execution graph does not match its physical plan');
    const plan = QueryPlanValidator.validate({
      ...legacyPlan,
      retrievalStrategy: physicalPlan.strategy,
      executionPlan: { operations: graphOperations },
    });

    return ExecutionEngine.executeOperations(plan, graphOperations);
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
