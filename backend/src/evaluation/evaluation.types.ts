/**
 * Intent labels used by the benchmark dataset. The chat pipeline no longer
 * classifies intent; these only describe what each benchmark turn asks for.
 */
export enum Intent {
  GENERAL_CHAT = 'GENERAL_CHAT',
  MOVIE_FACT = 'MOVIE_FACT',
  ENTITY_INFO = 'ENTITY_INFO',
  SECTION_QUERY = 'SECTION_QUERY',
  COMPARISON = 'COMPARISON',
  RECOMMENDATION = 'RECOMMENDATION',
  LIST_RECOMMENDATION = 'LIST_RECOMMENDATION',
  SIMILAR_MOVIES = 'SIMILAR_MOVIES',
  DISCOVERY = 'DISCOVERY',
  EXPLANATION = 'EXPLANATION',
  WHY_QUESTION = 'WHY_QUESTION',
  HOW_QUESTION = 'HOW_QUESTION',
  OPINION = 'OPINION',
  CLARIFICATION = 'CLARIFICATION',
}

export const QUERY_TASKS = [
  'GREETING',
  'MOVIE_RECOMMENDATION',
  'MOVIE_COMPARISON',
  'METADATA_QUERY',
  'FOLLOW_UP_CONVERSATION',
  'RAG_QUESTION',
] as const;

export type QueryTask = (typeof QUERY_TASKS)[number];

export type EvaluationCapability =
  | 'GENERAL_CHAT'
  | 'MOVIE_KNOWLEDGE'
  | 'RECOMMENDATIONS'
  | 'COMPARISON'
  | 'DISCOVERY'
  | 'META';

export type EvaluationAnswerType =
  | 'SUMMARY'
  | 'PLOT'
  | 'ENDING'
  | 'FACT'
  | 'FACT_COLLECTION'
  | 'TRIVIA'
  | 'CAST'
  | 'DIRECTOR'
  | 'TIMELINE'
  | 'COMPARISON'
  | 'RECOMMENDATION'
  | 'SEARCH_RESULTS'
  | 'GENERAL_CHAT'
  | 'INTRODUCTION'
  | 'UNKNOWN';

export type EvaluationKnowledgeDomain =
  | 'METADATA'
  | 'PLOT'
  | 'DETAILED_SUMMARY'
  | 'ENDING'
  | 'CHARACTERS'
  | 'CAST'
  | 'CREW'
  | 'PRODUCTION'
  | 'BEHIND_THE_SCENES'
  | 'BUDGET'
  | 'BOX_OFFICE'
  | 'AWARDS'
  | 'CRITICAL_RECEPTION'
  | 'THEMES'
  | 'GENRES'
  | 'RATINGS'
  | 'TRIVIA'
  | 'QUOTES'
  | 'SOUNDTRACK'
  | 'FILMING_LOCATIONS'
  | 'TIMELINE'
  | 'SIMILAR_MOVIES'
  | 'RECOMMENDATION_GRAPH'
  | 'FRANCHISE'
  | 'RELEASE_INFORMATION';

export type EvaluationCategory =
  | 'RECOMMENDATION'
  | 'FOLLOW_UP'
  | 'PLOT'
  | 'ENDING'
  | 'AWARDS'
  | 'BUDGET'
  | 'RUNTIME'
  | 'BOX_OFFICE'
  | 'SEQUEL'
  | 'PREQUEL'
  | 'FRANCHISE'
  | 'ACTOR'
  | 'DIRECTOR'
  | 'COMPARISON'
  | 'TRIVIA'
  | 'TIMELINE'
  | 'AMBIGUOUS'
  | 'PRONOUN_FOLLOW_UP'
  | 'MULTI_TURN'
  | 'CONSTRAINT_RECOMMENDATION'
  | 'GREETING'
  | 'SMALL_TALK'
  | 'ALIAS_VARIATION'
  | 'MISSPELLING'
  | 'FRANCHISE_WORDING'
  | 'ABBREVIATION'
  | 'SHORT_QUERY'
  | 'INCOMPLETE_QUERY'
  | 'LIST_QUERY'
  | 'COUNT_QUERY'
  | 'RANKING_QUERY'
  | 'SORTING_QUERY';

export interface EvaluationRules {
  requireGrounding: boolean;
  allowGeneralKnowledge: boolean;
  minimumRecommendationMatches?: number;
  maximumLatencyMs?: number;
  maximumTokens?: number;
  requiredTerms?: string[];
  forbiddenClaims?: string[];
}

export interface BenchmarkExpectation {
  capability: EvaluationCapability;
  intent: Intent;
  entities: string[];
  relationships: string[];
  retrievalRoute: Array<'STRUCTURED' | 'VECTOR' | 'GRAPH' | 'NONE'>;
  knowledgeDomains: EvaluationKnowledgeDomain[];
  movies: string[];
  constraints: Record<string, unknown>;
  answerType: EvaluationAnswerType;
}

export interface BenchmarkTurn {
  query: string;
  expected: BenchmarkExpectation;
  rules: EvaluationRules;
}

export interface MovieChatBenchmark {
  id: string;
  category: EvaluationCategory;
  description: string;
  turns: BenchmarkTurn[];
}

export interface RecommendationCandidate {
  movie: string;
  genres?: string[];
  themes?: string[];
  runtimeMinutes?: number;
  director?: string;
  actors?: string[];
}

export interface EvaluationActual {
  capability: EvaluationCapability;
  intent: Intent;
  entities: string[];
  relationships: string[];
  retrievalRoute: Array<'STRUCTURED' | 'VECTOR' | 'GRAPH' | 'NONE'>;
  knowledgeDomains: EvaluationKnowledgeDomain[];
  answerType: EvaluationAnswerType;
  constraints: Record<string, unknown>;
  movies: string[];
  recommendations: RecommendationCandidate[];
  citations: string[];
  supportedCitationIds: string[];
  unsupportedClaims: number;
  factualClaims: number;
  memoryEntities: string[];
  resolvedPronouns: string[];
  cacheHit: boolean;
  latencyMs: number;
  plannerMs: number;
  retrievalMs: number;
  composerMs: number;
  llmMs: number;
  tokens: number;
  plannerBypassed: boolean;
  plannerRetries: number;
  plannerFallback: boolean;
  promptSize: number;
  evidenceCount: number;
  promptReductionPercent: number;
}

export interface MetricScores {
  intentAccuracy: number;
  entityLinkingAccuracy: number;
  relationshipAccuracy: number;
  knowledgeRoutingAccuracy: number;
  recommendationAccuracy: number;
  citationCoverage: number;
  hallucinationRate: number;
  constraintSatisfaction: number;
  conversationMemoryAccuracy: number;
  pronounResolution: number;
  contextPreservation: number;
  followUpResolution: number;
  precisionAtK: number;
  recallAtK: number;
  diversity: number;
  genreMatch: number;
  themeMatch: number;
  runtimeMatch: number;
  directorSimilarity: number;
  actorSimilarity: number;
}

export interface EvaluationFailure {
  benchmarkId: string;
  turn: number;
  category: EvaluationCategory;
  expected: BenchmarkExpectation;
  actual: EvaluationActual;
  pipelineStage: string;
  failureReason: string;
  suggestedRootCause: string;
}

export interface EvaluationCaseResult {
  benchmarkId: string;
  turn: number;
  category: EvaluationCategory;
  scores: MetricScores;
  passed: boolean;
  failures: EvaluationFailure[];
  performance: Pick<
    EvaluationActual,
    'latencyMs' | 'plannerMs' | 'retrievalMs' | 'composerMs' | 'llmMs' | 'tokens'
  >;
  cacheHit: boolean;
  telemetry: Pick<
    EvaluationActual,
    | 'plannerBypassed'
    | 'plannerRetries'
    | 'plannerFallback'
    | 'promptSize'
    | 'evidenceCount'
    | 'promptReductionPercent'
  >;
}

export interface EvaluationReport {
  schemaVersion: 1;
  generatedAt: string;
  benchmarkCount: number;
  turnCount: number;
  overallScore: number;
  intentAccuracy: number;
  retrievalAccuracy: number;
  recommendationAccuracy: number;
  conversationAccuracy: number;
  citationCoverage: number;
  groundingAccuracy: number;
  hallucinationRate: number;
  constraintSatisfaction: number;
  averageLatencyMs: number;
  averageTokens: number;
  cacheHitRate: number;
  plannerBypassRate: number;
  plannerSuccessRate: number;
  plannerRetryRate: number;
  plannerFallbackRate: number;
  averagePromptSize: number;
  averageEvidenceCount: number;
  entityExtractionAccuracy: number;
  aliasResolutionAccuracy: number;
  franchiseResolutionAccuracy: number;
  clarificationRate: number;
  promptTokenReduction: number;
  performance: {
    latency: Percentiles;
    retrieval: Percentiles;
    planner: Percentiles;
    composer: Percentiles;
    llm: Percentiles;
  };
  failuresByCategory: Record<string, number>;
  failures: EvaluationFailure[];
  results: EvaluationCaseResult[];
}

export interface Percentiles {
  p50: number;
  p95: number;
  p99: number;
}
