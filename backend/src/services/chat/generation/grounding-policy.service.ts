import type { QueryUnderstanding } from '@/interfaces/query-understanding';
import { Intent } from '@/interfaces/query-understanding';
import type { RetrievalEngineResult } from '@/interfaces/retrieval';
import { MIN_USABLE_RETRIEVAL_SCORE } from '@/interfaces/retrieval';

const FACTUAL_TASKS = new Set<QueryUnderstanding['task']>([
  'RAG_QUESTION',
  'METADATA_QUERY',
  'MOVIE_RECOMMENDATION',
  'MOVIE_COMPARISON',
  'FOLLOW_UP_CONVERSATION',
]);

const REQUIREMENTS: Readonly<
  Record<
    QueryUnderstanding['task'],
    {
      minimumChunks: number;
      minimumConfidence: number;
    }
  >
> = {
  GREETING: { minimumChunks: 0, minimumConfidence: 0 },
  FOLLOW_UP_CONVERSATION: { minimumChunks: 1, minimumConfidence: 0.3 },
  RAG_QUESTION: { minimumChunks: 1, minimumConfidence: 0.32 },
  METADATA_QUERY: { minimumChunks: 1, minimumConfidence: 0.45 },
  MOVIE_RECOMMENDATION: { minimumChunks: 2, minimumConfidence: 0.38 },
  MOVIE_COMPARISON: { minimumChunks: 2, minimumConfidence: 0.4 },
};

export type EvidenceGateDecision = Readonly<{
  allowed: boolean;
  reason: string;
}>;

export class GroundingPolicy {
  static evaluate(
    understanding: QueryUnderstanding,
    retrieval: RetrievalEngineResult,
  ): EvidenceGateDecision {
    if (
      understanding.intent === Intent.CLARIFICATION ||
      !FACTUAL_TASKS.has(understanding.task)
    )
      return { allowed: true, reason: 'not-grounded' };

    const requirement = REQUIREMENTS[understanding.task];
    const structurallyValid = retrieval.chunks.filter(
      ({ score, source, text }) =>
        Number.isFinite(score) && Boolean(source.trim()) && Boolean(text.trim()),
    );

    if (structurallyValid.length < requirement.minimumChunks)
      return { allowed: false, reason: 'insufficient-chunks' };

    const usableConfidence =
      structurallyValid.slice(0, 3).reduce((sum, { score }) => sum + score, 0) /
      Math.min(3, structurallyValid.length);
    if (
      usableConfidence <
      Math.max(MIN_USABLE_RETRIEVAL_SCORE, requirement.minimumConfidence)
    )
      return { allowed: false, reason: 'low-confidence' };

    return { allowed: true, reason: 'sufficient-evidence' };
  }
}
