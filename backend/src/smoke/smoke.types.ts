export interface SmokeExpectation {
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
  resolvedMovies: string[];
  evidenceSections: string[];
  retrievedChunks: number;
  answer: string;
  fallback: boolean;
}
