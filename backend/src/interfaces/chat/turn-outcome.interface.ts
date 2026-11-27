import type { ExecutionResult } from '@/interfaces/execution';
import type { GenerationResult } from '@/interfaces/generation';
import type { RetrievedChunk } from '@/interfaces/rag';

export type TurnOutcomeStatus =
  'SUCCESS' | 'INSUFFICIENT_EVIDENCE' | 'GENERATION_FAILURE';

export interface TurnOutcome {
  status: TurnOutcomeStatus;
  query: string;
  answer: string;
  sources: RetrievedChunk[];
  execution: ExecutionResult | null;
  generation?: GenerationResult;
  error?: string;
}
