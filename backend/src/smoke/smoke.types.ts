import type { ConversationContextEntry } from '@/interfaces/conversations';
import type { QueryUnderstanding } from '@/interfaces/query-understanding';

export interface SmokeExpectation {
  intent?: string | undefined;
  entities?: string[] | undefined;
  minimumChunks?: number | undefined;
  maximumChunks?: number | undefined;
  activeMovie?: string | undefined;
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
  understanding: QueryUnderstanding;
  resolvedMovies: string[];
  evidenceSections: string[];
  retrievedChunks: number;
  answer: string;
  fallback: boolean;
  contextBefore: readonly ConversationContextEntry[];
  contextAfter: readonly ConversationContextEntry[];
}
