import type {
  ConversationContextEntry,
  ConversationResolutionResult,
  PendingConversationClarification,
} from '@/interfaces/conversations';
import type { ExecutionResult } from '@/interfaces/execution';
import type { GenerationResult } from '@/interfaces/generation';
import type { RetrievedChunk } from '@/interfaces/rag';
import type { QueryUnderstanding } from '@/interfaces/query-understanding';

export type TurnOutcomeStatus =
  | 'SUCCESS'
  | 'NEEDS_CLARIFICATION'
  | 'INSUFFICIENT_EVIDENCE'
  | 'PLANNING_FAILURE'
  | 'RETRIEVAL_FAILURE'
  | 'GENERATION_FAILURE';

export interface TurnOutcome {
  status: TurnOutcomeStatus;
  query: string;
  understanding: QueryUnderstanding | null;
  answer: string;
  sources: RetrievedChunk[];
  execution: ExecutionResult | null;
  resolution: ConversationResolutionResult;
  contextEntry: ConversationContextEntry | null;
  pendingClarification: PendingConversationClarification | null;
  generation?: GenerationResult;
  error?: string;
}
