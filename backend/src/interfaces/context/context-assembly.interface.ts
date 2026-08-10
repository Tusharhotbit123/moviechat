import type { QueryAnalysisResult } from '@/interfaces/query-understanding';
import type { RetrievalEngineResult } from '@/interfaces/retrieval';
import type { CanonicalQuery } from '@/services/chat/preprocessing';

export type ContextBlockType =
  | 'retrieval'
  | 'conversation'
  | 'statistics'
  | 'metadata'
  | 'external';

export type ContextBlock = Readonly<{
  type: ContextBlockType;
  source: string;
  priority: number;
  content: string;
  evidenceId?: string;
}>;

export type ConversationContextItem = Readonly<{
  role: 'user' | 'assistant';
  content: string;
}>;

export type ContextAssemblyInput = Readonly<{
  retrieval: RetrievalEngineResult;
  conversation?: readonly ConversationContextItem[];
  statistics?: Readonly<Record<string, unknown>>;
  metadata?: Readonly<Record<string, unknown>>;
}>;

export type ContextAssemblyResult = Readonly<{
  blocks: readonly ContextBlock[];
  estimatedTokens: number;
  totalBlocks: number;
  processingTimeMs: number;
}>;

export interface ContextSource {
  readonly name: string;
  readonly getContext: (
    query: CanonicalQuery,
    analysis: QueryAnalysisResult,
    input: ContextAssemblyInput,
  ) => Promise<readonly ContextBlock[]>;
}
