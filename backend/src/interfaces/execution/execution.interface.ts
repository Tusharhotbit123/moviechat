import type { RetrievedChunk } from '@/interfaces/rag';
import type { ContextBuildResult, Evidence } from '@/interfaces/evidence';

export interface ExecutionResult {
  structuredData: Record<string, unknown>;
  documents: RetrievedChunk[];
  metadata: Record<string, unknown>;
  evidence?: Evidence;
  context?: ContextBuildResult;
}
