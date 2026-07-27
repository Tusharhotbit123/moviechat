import type { ConversationState } from '@/interfaces/conversations';
import type { QueryPlan } from '@/interfaces/query-understanding';

export interface SmokeExpectation {
  intent?: string | undefined;
  entities?: string[] | undefined;
  operationTypes?: string[] | undefined;
  minimumChunks?: number | undefined;
  maximumChunks?: number | undefined;
  activeMovie?: string | undefined;
  activeTopic?: string | undefined;
  minimumRecommendations?: number | undefined;
  comparedMovies?: string[] | undefined;
  usesRecommendationContext?: boolean | undefined;
  answerMustNotFallback?: boolean | undefined;
  fallbackOrClarification?: boolean | undefined;
  answerContainsAny?: string[] | undefined;
  answerExcludes?: string[] | undefined;
}

export interface SmokeScenario {
  id: string;
  description: string;
  turns: string[];
  expect: SmokeExpectation;
}

export interface SmokeTurn {
  query: string;
  plan: QueryPlan;
  resolvedMovies: string[];
  evidenceSections: string[];
  retrievedChunks: number;
  answer: string;
  fallback: boolean;
  stateBefore: ConversationState;
  stateAfter: ConversationState;
}
