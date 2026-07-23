import type { RetrievedChunk } from '@/interfaces/rag';
import type { ContextBuildResult, Evidence } from '@/interfaces/evidence';
import type { Operation, QueryPlan } from '@/interfaces/query-understanding';

export interface ExecutionResult {
  structuredData: Record<string, unknown>;
  documents: RetrievedChunk[];
  metadata: Record<string, unknown>;
  evidence?: Evidence;
  context?: ContextBuildResult;
}

export interface ExecutionContext {
  plan: QueryPlan;
  operationIndex: number;
  accumulated: ExecutionResult;
  handledOperationIndexes: Set<number>;
}

export interface Executor {
  readonly id: string;
  supports(operation: Operation): boolean;
  execute(operation: Operation, context: ExecutionContext): Promise<ExecutionResult>;
}
