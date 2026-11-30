import type { GenerationResult } from '@/services/chat/generation/generation-engine.interface.js';
import type { RetrievedChunk } from '@/repositories/rag/retrieval.types.js';

export type TurnOutcomeStatus =
  'SUCCESS' | 'INSUFFICIENT_EVIDENCE' | 'GENERATION_FAILURE';

/** The result of one chat turn. */
export interface TurnOutcome {
  status: TurnOutcomeStatus;
  answer: string;
  /** Cited sources: retrieved chunks, catalog facts and DB lookup rows. */
  sources: RetrievedChunk[];
  /** What the turn did (matched movies, retrieval, grounding, lookups); stored with the reply. */
  metadata: Record<string, unknown>;
  generation?: GenerationResult;
  error?: string;
}
