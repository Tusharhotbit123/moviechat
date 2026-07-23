import type { ConversationState } from '@/interfaces/conversations';
import type { ExecutionResult } from '@/interfaces/execution';
import type { Operation, QueryPlan } from '@/interfaces/query-understanding';

export interface TranscriptMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ExpectedBehavior {
  outcome: 'GROUNDED_ANSWER' | 'CLARIFICATION';
  needs_clarification: boolean;
  assertions: string[];
  forbidden_claims: string[];
}

export interface ConversationalEvaluationCase {
  id: string;
  category: string;
  initial_conversation: TranscriptMessage[];
  user_query: string;
  expected_resolved_entities: string[];
  expected_evidence_sections: string[];
  expected_execution_plan: Operation[];
  expected_retrieval_scope: {
    mode: string;
    movies: string[];
    filters?: Record<string, unknown> | undefined;
  };
  expected_behavior: ExpectedBehavior;
}

/** Kept for users of the original, flat evaluation dataset. */
export interface LegacyEvaluationCase {
  query: string;
  expected_movie: string;
  expected_sections: string[];
  expected_contains: string[];
  expected_not_contains: string[];
}

export type EvaluationCase = ConversationalEvaluationCase | LegacyEvaluationCase;

export interface TurnTrace {
  userQuery: string;
  plannerOutput: QueryPlan | null;
  executionPlan: Operation[];
  entityResolution: unknown;
  retrievedChunks: Array<Record<string, unknown>>;
  evidenceSections: string[];
  finalPrompt: unknown;
  finalAnswer: string;
  conversationStateBefore: ConversationState;
  conversationStateAfter: ConversationState;
  latencyMs: number;
  retrievalScope: {
    mode: string;
    movies: string[];
    movieIds: string[];
    filters?: Record<string, unknown> | undefined;
  };
  fallbackTriggered: boolean;
  error?: string;
}

export interface ValidationChecks {
  planner: boolean;
  entities: boolean;
  evidenceSections: boolean;
  executionPlan: boolean;
  retrievalScope: boolean;
  semanticAssertions: boolean;
  forbiddenClaims: boolean;
  groundedness: boolean;
  clarification: boolean;
  conversationMemory: boolean;
}

export type RootCause =
  | 'planner'
  | 'entity resolution'
  | 'retrieval'
  | 'generation'
  | 'conversation state'
  | 'validation';

export interface EvaluationCaseResult {
  id: string;
  category: string;
  query: string;
  expectedMovie: string;
  expected: Record<string, unknown>;
  actual: Record<string, unknown>;
  inputTranscript: TranscriptMessage[];
  conversationTranscript: TranscriptMessage[];
  turns: TurnTrace[];
  plannerOutput: QueryPlan | null;
  executionPlan: Operation[];
  retrievedEvidence: Array<Record<string, unknown>>;
  response: string;
  plannerSuccess: boolean;
  entityResolutionSuccess: boolean;
  retrievalSuccess: boolean;
  conversationMemorySuccess: boolean;
  groundedResponse: boolean;
  groundedCitations: boolean;
  fallbackTriggered: boolean;
  evidenceSectionsSelected: string[];
  latencyMs: number;
  retrievedChunks: number;
  resolvedMovie: string | null;
  citations: Array<{ title: string; uri: string }>;
  checks: ValidationChecks & {
    expectedSections: boolean;
    expectedContains: boolean;
    expectedNotContains: boolean;
    evidenceSupportsExpectedContains: boolean;
  };
  passed: boolean;
  rootCause: RootCause | null;
  validationNotes: string[];
  error?: string;
}

export interface CategoryFailure {
  category: string;
  total: number;
  failed: number;
  successRate: number;
}

export interface EvaluationSummary {
  totalCases: number;
  passed: number;
  failed: number;
  successRate: number;
  plannerAccuracy: number;
  entityResolution: number;
  retrievalAccuracy: number;
  conversationMemoryAccuracy: number;
  groundedResponses: number;
  groundednessAccuracy: number;
  fallbackRate: number;
  averageLatencyMs: number;
  averageRetrievedChunks: number;
  failureBreakdownByCategory: CategoryFailure[];
}

export interface EvaluationReport {
  schemaVersion: '2.0.0';
  generatedAt: string;
  dataset: string;
  summary: EvaluationSummary;
  cases: EvaluationCaseResult[];
}

export interface SemanticJudgement {
  assertionsSatisfied: boolean;
  forbiddenClaimsAbsent: boolean;
  grounded: boolean;
  notes: string[];
}

export interface EvaluationSession {
  runTurn(query: string): Promise<TurnTrace>;
  useRecordedAssistant?(content: string): void;
  close(): Promise<void>;
}

export interface EvaluationDependencies {
  createSession?: () => Promise<EvaluationSession> | EvaluationSession;
  judge?: (
    testCase: ConversationalEvaluationCase,
    trace: TurnTrace,
  ) => Promise<SemanticJudgement>;
  plan?(query: string): Promise<QueryPlan>;
  execute?(plan: QueryPlan): Promise<ExecutionResult>;
  answer?(query: string, execution: ExecutionResult): Promise<string>;
}
