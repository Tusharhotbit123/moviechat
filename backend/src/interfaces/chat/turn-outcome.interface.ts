import type { ConversationState } from '@/interfaces/conversations';
import type { ExecutionResult } from '@/interfaces/execution';
import type { GenerationResult } from '@/interfaces/generation';
import type { RetrievedChunk } from '@/interfaces/rag';
import type { QueryPlan } from '@/interfaces/query-understanding';

export type TurnOutcomeStatus =
  | 'SUCCESS'
  | 'NEEDS_CLARIFICATION'
  | 'NO_ENTITY_MATCH'
  | 'INSUFFICIENT_EVIDENCE'
  | 'PLANNING_FAILURE'
  | 'RETRIEVAL_FAILURE'
  | 'GENERATION_FAILURE';

export interface TurnOutcome {
  status: TurnOutcomeStatus;
  query: string;
  plan: QueryPlan | null;
  answer: string;
  sources: RetrievedChunk[];
  execution: ExecutionResult | null;
  stateBefore: ConversationState;
  stateAfter: ConversationState;
  generation?: GenerationResult;
  error?: string;
}
