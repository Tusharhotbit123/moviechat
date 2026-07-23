import type { ExecutionResult } from '@/interfaces/execution';
import { queryPlanSchema, type Operation } from '@/interfaces/query-understanding';
import { INSUFFICIENT_EVIDENCE_RESPONSE } from '@/services/chat/grounded-answer.service.js';
import type {
  ConversationalEvaluationCase,
  EvaluationCase,
  EvaluationCaseResult,
  EvaluationDependencies,
  EvaluationReport,
  EvaluationSummary,
  LegacyEvaluationCase,
  RootCause,
  TranscriptMessage,
  TurnTrace,
} from './evaluation.types.js';

const normalize = (value: string): string =>
  value.normalize('NFKD').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const containsSet = (actual: string[], expected: string[]): boolean => {
  const values = new Set(actual.map(normalize));

  return expected.every((item) => values.has(normalize(item)));
};

const operationKey = (operation: Operation): string => {
  const record = operation as unknown as Record<string, unknown>;
  const sorted = Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));

  return JSON.stringify(sorted).toLocaleLowerCase();
};

const samePlan = (actual: Operation[], expected: Operation[]): boolean =>
  actual.length === expected.length
  && actual.every((operation, index) => operationKey(operation) === operationKey(expected[index]!));
const percentage = (value: number, total: number): number =>
  total ? Number(((value / total) * 100).toFixed(2)) : 0;
const isLegacy = (testCase: EvaluationCase): testCase is LegacyEvaluationCase =>
  'query' in testCase;
const asRecords = (trace: TurnTrace): Array<Record<string, unknown>> => trace.retrievedChunks;
const finalEntityTitles = (trace: TurnTrace): string[] => [
  ...trace.retrievalScope.movies,
  ...(trace.plannerOutput?.entities ?? []),
];

const causeFor = (checks: EvaluationCaseResult['checks']): RootCause | null => {
  if (!checks.planner || !checks.executionPlan) return 'planner';
  if (!checks.entities) return 'entity resolution';
  if (!checks.retrievalScope || !checks.evidenceSections) return 'retrieval';
  if (!checks.conversationMemory) return 'conversation state';
  if (!checks.semanticAssertions || !checks.forbiddenClaims || !checks.groundedness
      || !checks.clarification) return 'generation';

  return null;
};

export const summarizeEvaluation = (cases: EvaluationCaseResult[]): EvaluationSummary => {
  const total = cases.length;
  const sum = (select: (result: EvaluationCaseResult) => number): number =>
    cases.reduce((current, item) => current + select(item), 0);
  const categories = [...new Set(cases.map(({ category }) => category))];
  const passed = sum(({ passed: value }) => Number(value));

  return {
    totalCases: total,
    passed,
    failed: total - passed,
    successRate: percentage(passed, total),
    plannerAccuracy: percentage(sum((item) => Number(item.plannerSuccess)), total),
    entityResolution: percentage(sum((item) => Number(item.entityResolutionSuccess)), total),
    retrievalAccuracy: percentage(sum((item) => Number(item.retrievalSuccess)), total),
    conversationMemoryAccuracy: percentage(
      sum((item) => Number(item.conversationMemorySuccess)),
      total,
    ),
    groundedResponses: percentage(sum((item) => Number(item.groundedResponse)), total),
    groundednessAccuracy: percentage(sum((item) => Number(item.groundedResponse)), total),
    fallbackRate: percentage(sum((item) => Number(item.fallbackTriggered)), total),
    averageLatencyMs: total ? Number((sum((item) => item.latencyMs) / total).toFixed(2)) : 0,
    averageRetrievedChunks: total
      ? Number((sum((item) => item.retrievedChunks) / total).toFixed(2))
      : 0,
    failureBreakdownByCategory: categories.map((category) => {
      const selected = cases.filter((item) => item.category === category);
      const categoryPassed = selected.filter(({ passed: value }) => value).length;

      return {
        category,
        total: selected.length,
        failed: selected.length - categoryPassed,
        successRate: percentage(categoryPassed, selected.length),
      };
    }),
  };
};

export class EvaluationRunner {
  constructor(private readonly dependencies: EvaluationDependencies) {}

  async run(cases: EvaluationCase[], dataset: string): Promise<EvaluationReport> {
    const results: EvaluationCaseResult[] = [];
    for (const testCase of cases)
      results.push(isLegacy(testCase)
        ? await this.runLegacyCase(testCase)
        : await this.runConversationalCase(testCase));

    return {
      schemaVersion: '2.0.0',
      generatedAt: new Date().toISOString(),
      dataset,
      summary: summarizeEvaluation(results),
      cases: results,
    };
  }

  private async runConversationalCase(
    testCase: ConversationalEvaluationCase,
  ): Promise<EvaluationCaseResult> {
    if (!this.dependencies.createSession)
      throw new Error('Conversational evaluation requires createSession');
    const session = await this.dependencies.createSession();
    const turns: TurnTrace[] = [];
    const actualTranscript: TranscriptMessage[] = [];
    try {
      // Every historical user message is executed by production. When the dataset supplies the
      // corresponding assistant message, it replaces generated prose in recent-history only so
      // the next planner turn receives the transcript exactly as authored.
      for (let index = 0; index < testCase.initial_conversation.length; index += 1) {
        const message = testCase.initial_conversation[index]!;
        if (message.role !== 'user') continue;
        const trace = await session.runTurn(message.content);
        turns.push(trace);
        actualTranscript.push({ role: 'user', content: message.content });
        const recordedAssistant = testCase.initial_conversation[index + 1];
        if (recordedAssistant?.role === 'assistant') {
          session.useRecordedAssistant?.(recordedAssistant.content);
          actualTranscript.push(recordedAssistant);
          index += 1;
        } else {
          actualTranscript.push({ role: 'assistant', content: trace.finalAnswer });
        }
      }
      const finalTrace = await session.runTurn(testCase.user_query);
      turns.push(finalTrace);
      actualTranscript.push(
        { role: 'user', content: testCase.user_query },
        { role: 'assistant', content: finalTrace.finalAnswer },
      );

      const planner = finalTrace.plannerOutput;
      const plannerValid = planner !== null && queryPlanSchema.safeParse(planner).success;
      const entities = finalEntityTitles(finalTrace);
      const entitySuccess = containsSet(entities, testCase.expected_resolved_entities);
      const sectionSuccess = containsSet(
        finalTrace.evidenceSections,
        testCase.expected_evidence_sections,
      );
      const executionPlanSuccess = samePlan(
        finalTrace.executionPlan,
        testCase.expected_execution_plan,
      );
      const scopeSuccess = normalize(finalTrace.retrievalScope.mode)
        === normalize(testCase.expected_retrieval_scope.mode)
        && containsSet(
          finalTrace.retrievalScope.movies,
          testCase.expected_retrieval_scope.movies,
        )
        && (!testCase.expected_retrieval_scope.filters
          || Object.entries(testCase.expected_retrieval_scope.filters).every(([key, value]) =>
            JSON.stringify(finalTrace.retrievalScope.filters?.[key]).toLocaleLowerCase()
              === JSON.stringify(value).toLocaleLowerCase()));
      const expectedClarification = testCase.expected_behavior.needs_clarification;
      const clarificationSuccess = planner?.needsClarification === expectedClarification;
      const stateEntities = [
        ...finalTrace.conversationStateAfter.activeEntities,
        ...(finalTrace.conversationStateAfter.activeMovie
          ? [finalTrace.conversationStateAfter.activeMovie] : []),
        ...finalTrace.conversationStateAfter.lastComparedMovies,
        ...finalTrace.conversationStateAfter.lastRecommendation,
      ];
      const memorySuccess = testCase.initial_conversation.length === 0
        || expectedClarification
        || containsSet(stateEntities, testCase.expected_resolved_entities);
      const judgement = this.dependencies.judge
        ? await this.dependencies.judge(testCase, finalTrace)
        : {
          assertionsSatisfied: true,
          forbiddenClaimsAbsent: true,
          grounded: finalTrace.retrievedChunks.length > 0,
          notes: ['Semantic judge was not configured'],
        };
      const expectedGrounded = testCase.expected_behavior.outcome === 'GROUNDED_ANSWER';
      const grounded = expectedGrounded
        ? judgement.grounded && !finalTrace.fallbackTriggered
        : clarificationSuccess;
      const retrievalSuccess = expectedClarification
        ? finalTrace.retrievedChunks.length === 0
        : entitySuccess && sectionSuccess && scopeSuccess && finalTrace.retrievedChunks.length > 0;
      const checks = {
        planner: plannerValid,
        entities: entitySuccess,
        evidenceSections: sectionSuccess,
        executionPlan: executionPlanSuccess,
        retrievalScope: scopeSuccess,
        semanticAssertions: judgement.assertionsSatisfied,
        forbiddenClaims: judgement.forbiddenClaimsAbsent,
        groundedness: grounded,
        clarification: clarificationSuccess,
        conversationMemory: memorySuccess,
        expectedSections: sectionSuccess,
        expectedContains: judgement.assertionsSatisfied,
        expectedNotContains: judgement.forbiddenClaimsAbsent,
        evidenceSupportsExpectedContains: judgement.grounded,
      };
      const passed = Object.values(checks).every(Boolean);
      const notes = [...judgement.notes];
      for (const [name, value] of Object.entries(checks))
        if (!value) notes.push(`Failed validation: ${name}`);
      const resolved = testCase.expected_resolved_entities.find((title) =>
        entities.some((actual) => normalize(actual) === normalize(title))) ?? null;

      return {
        id: testCase.id,
        category: testCase.category,
        query: testCase.user_query,
        expectedMovie: testCase.expected_resolved_entities[0] ?? '',
        expected: {
          resolvedEntities: testCase.expected_resolved_entities,
          evidenceSections: testCase.expected_evidence_sections,
          executionPlan: testCase.expected_execution_plan,
          retrievalScope: testCase.expected_retrieval_scope,
          behavior: testCase.expected_behavior,
        },
        actual: {
          resolvedEntities: entities,
          evidenceSections: finalTrace.evidenceSections,
          executionPlan: finalTrace.executionPlan,
          retrievalScope: finalTrace.retrievalScope,
          needsClarification: planner?.needsClarification ?? false,
        },
        inputTranscript: testCase.initial_conversation,
        conversationTranscript: actualTranscript,
        turns,
        plannerOutput: planner,
        executionPlan: finalTrace.executionPlan,
        retrievedEvidence: asRecords(finalTrace),
        response: finalTrace.finalAnswer,
        plannerSuccess: plannerValid && executionPlanSuccess,
        entityResolutionSuccess: entitySuccess,
        retrievalSuccess,
        conversationMemorySuccess: memorySuccess,
        groundedResponse: grounded,
        groundedCitations: finalTrace.retrievedChunks.every(({ sourceUri }) =>
          typeof sourceUri === 'string' && sourceUri.length > 0),
        fallbackTriggered: finalTrace.fallbackTriggered,
        evidenceSectionsSelected: finalTrace.evidenceSections,
        latencyMs: turns.reduce((sum, turn) => sum + turn.latencyMs, 0),
        retrievedChunks: finalTrace.retrievedChunks.length,
        resolvedMovie: resolved,
        citations: finalTrace.retrievedChunks
          .filter(({ title, sourceUri }) => typeof title === 'string' && typeof sourceUri === 'string')
          .map(({ title, sourceUri }) => ({ title: String(title), uri: String(sourceUri) })),
        checks,
        passed,
        rootCause: causeFor(checks),
        validationNotes: notes,
        ...(finalTrace.error ? { error: finalTrace.error } : {}),
      };
    } catch (error) {
      return this.failedResult(
        testCase.id,
        testCase.category,
        testCase.user_query,
        testCase.initial_conversation,
        turns,
        error,
      );
    } finally {
      await session.close();
    }
  }

  private async runLegacyCase(testCase: LegacyEvaluationCase): Promise<EvaluationCaseResult> {
    if (!this.dependencies.plan || !this.dependencies.execute || !this.dependencies.answer)
      return this.failedResult('legacy', 'legacy', testCase.query, [], [], new Error(
        'Legacy evaluation dependencies are unavailable',
      ));
    const startedAt = performance.now();
    try {
      const plan = await this.dependencies.plan(testCase.query);
      const execution = await this.dependencies.execute(plan);
      const evidence = execution.context?.evidence ?? execution.evidence?.items ?? [];
      const sections = [...new Set(evidence
        .map(({ section }) => section)
        .filter((section): section is string => typeof section === 'string' && section.length > 0))];
      const title = this.resolvedTitle(execution);
      const entitySuccess = normalize(title ?? '') === normalize(testCase.expected_movie);
      const sectionSuccess = containsSet(sections, testCase.expected_sections);
      const evidenceText = evidence.map(({ text }) => text).join('\n');
      const contains = testCase.expected_contains.every((value) =>
        normalize(evidenceText).includes(normalize(value)));
      const retrieval = entitySuccess && sectionSuccess && contains && evidence.length > 0;
      const response = retrieval
        ? await this.dependencies.answer(testCase.query, execution)
        : INSUFFICIENT_EVIDENCE_RESPONSE;
      const expectedContains = testCase.expected_contains.every((value) =>
        normalize(response).includes(normalize(value)));
      const expectedNotContains = testCase.expected_not_contains.every((value) =>
        !normalize(response).includes(normalize(value)));
      const checks = {
        planner: queryPlanSchema.safeParse(plan).success,
        entities: entitySuccess,
        evidenceSections: sectionSuccess,
        executionPlan: plan.executionPlan.operations.length > 0,
        retrievalScope: entitySuccess,
        semanticAssertions: expectedContains,
        forbiddenClaims: expectedNotContains,
        groundedness: retrieval,
        clarification: true,
        conversationMemory: true,
        expectedSections: sectionSuccess,
        expectedContains,
        expectedNotContains,
        evidenceSupportsExpectedContains: contains,
      };
      const passed = Object.values(checks).every(Boolean);

      return {
        id: testCase.query,
        category: 'legacy',
        query: testCase.query,
        expectedMovie: testCase.expected_movie,
        expected: testCase as unknown as Record<string, unknown>,
        actual: { resolvedMovie: title, evidenceSections: sections },
        inputTranscript: [],
        conversationTranscript: [],
        turns: [],
        plannerOutput: plan,
        executionPlan: plan.executionPlan.operations,
        retrievedEvidence: [],
        response,
        plannerSuccess: checks.planner,
        entityResolutionSuccess: entitySuccess,
        retrievalSuccess: retrieval,
        conversationMemorySuccess: true,
        groundedResponse: retrieval && expectedContains && expectedNotContains,
        groundedCitations: execution.documents.every(({ sourceUri }) => Boolean(sourceUri)),
        fallbackTriggered: response === INSUFFICIENT_EVIDENCE_RESPONSE,
        evidenceSectionsSelected: sections,
        latencyMs: Math.round(performance.now() - startedAt),
        retrievedChunks: Number(execution.metadata.retrievedChunks ?? execution.documents.length),
        resolvedMovie: title,
        citations: execution.documents.map(({ title: citationTitle, sourceUri }) => ({
          title: citationTitle,
          uri: sourceUri,
        })),
        checks,
        passed,
        rootCause: causeFor(checks),
        validationNotes: [],
      };
    } catch (error) {
      return this.failedResult(testCase.query, 'legacy', testCase.query, [], [], error);
    }
  }

  private resolvedTitle(execution: ExecutionResult): string | null {
    const resolution = execution.structuredData.entityResolution as Record<string, unknown> | undefined;
    if (typeof resolution?.title === 'string') return resolution.title;
    const movies = execution.structuredData.movies;
    if (!Array.isArray(movies) || movies.length !== 1) return null;
    const title = (movies[0] as Record<string, unknown>).title;

    return typeof title === 'string' ? title : null;
  }

  private failedResult(
    id: string,
    category: string,
    query: string,
    inputTranscript: TranscriptMessage[],
    turns: TurnTrace[],
    error: unknown,
  ): EvaluationCaseResult {
    const checks = {
      planner: false,
      entities: false,
      evidenceSections: false,
      executionPlan: false,
      retrievalScope: false,
      semanticAssertions: false,
      forbiddenClaims: true,
      groundedness: false,
      clarification: false,
      conversationMemory: false,
      expectedSections: false,
      expectedContains: false,
      expectedNotContains: true,
      evidenceSupportsExpectedContains: false,
    };

    return {
      id, category, query, expectedMovie: '', expected: {}, actual: {},
      inputTranscript, conversationTranscript: [], turns,
      plannerOutput: null, executionPlan: [], retrievedEvidence: [],
      response: INSUFFICIENT_EVIDENCE_RESPONSE,
      plannerSuccess: false, entityResolutionSuccess: false, retrievalSuccess: false,
      conversationMemorySuccess: false, groundedResponse: false, groundedCitations: false,
      fallbackTriggered: true,
      evidenceSectionsSelected: [],
      latencyMs: turns.reduce((sum, turn) => sum + turn.latencyMs, 0),
      retrievedChunks: 0, resolvedMovie: null, citations: [], checks,
      passed: false, rootCause: 'validation', validationNotes: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
