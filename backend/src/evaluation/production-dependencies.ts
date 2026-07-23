import { Intent, type QueryPlan } from '@/interfaces/query-understanding';
import type { ConversationState } from '@/interfaces/conversations';
import type { ExecutionResult } from '@/interfaces/execution';
import type { RetrievedChunk } from '@/interfaces/rag';
import type { ChatMessage } from '@/interfaces/chat';
import {
  buildGeneralChatPrompt,
  buildRagPrompt,
  GroundedAnswerService,
  INSUFFICIENT_EVIDENCE_RESPONSE,
  LlmChatService,
} from '@/services/chat';
import { ConversationStateService } from '@/services/conversations';
import { ExecutionEngine } from '@/services/execution';
import { QueryUnderstandingService } from '@/services/query-understanding';
import type {
  ConversationalEvaluationCase,
  EvaluationDependencies,
  EvaluationSession,
  SemanticJudgement,
  TranscriptMessage,
  TurnTrace,
} from './evaluation.types.js';

const cloneState = (state: ConversationState): ConversationState =>
  structuredClone(state);

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

const movieRows = (execution: ExecutionResult | null): Array<Record<string, unknown>> =>
  execution && Array.isArray(execution.structuredData.movies)
    ? execution.structuredData.movies as Array<Record<string, unknown>>
    : [];

const traceChunks = (sources: RetrievedChunk[]): Array<Record<string, unknown>> =>
  sources.map((chunk) => {
    const metadata = chunk.metadata !== null && typeof chunk.metadata === 'object'
      ? chunk.metadata as Record<string, unknown>
      : {};

    return {
    id: chunk.id,
    documentId: chunk.documentId,
    movieId: typeof metadata.movieId === 'string' ? metadata.movieId : null,
    title: chunk.title,
    section: typeof metadata.section === 'string' ? metadata.section : null,
    score: chunk.score,
    sourceUri: chunk.sourceUri,
    content: chunk.content,
    };
  });

const resolutionTrace = (execution: ExecutionResult | null): unknown => {
  if (!execution) return null;

  return execution.structuredData.entityResolution
    ?? execution.structuredData.entityResolutions
    ?? movieRows(execution).map(({ id, title }) => ({ movieId: id, canonicalTitle: title }));
};

const retrievalScope = (
  plan: QueryPlan,
  execution: ExecutionResult | null,
): TurnTrace['retrievalScope'] => {
  const rows = movieRows(execution);
  const movies = rows.map(({ title }) => title).filter((title): title is string =>
    typeof title === 'string' && title.length > 0);
  const movieIds = rows.map(({ id }) => id).filter((id): id is string =>
    typeof id === 'string' && id.length > 0);
  const hasLookup = plan.executionPlan.operations.some(({ type }) => type === 'ENTITY_LOOKUP');
  const mode = hasLookup ? 'MOVIE_IDS'
    : plan.executionPlan.operations.length ? 'CATALOG'
      : 'NONE';

  return {
    mode,
    movies,
    movieIds,
    ...(Object.keys(plan.filters).length ? { filters: plan.filters } : {}),
  };
};

class ProductionEvaluationSession implements EvaluationSession {
  private state = ConversationStateService.empty();
  private readonly history: TranscriptMessage[] = [];

  async runTurn(query: string): Promise<TurnTrace> {
    const startedAt = performance.now();
    const before = cloneState(this.state);
    let plan: QueryPlan | null = null;
    let execution: ExecutionResult | null = null;
    let sources: RetrievedChunk[] = [];
    let prompt: ChatMessage[] | null = null;
    let answer = '';
    let fallbackTriggered = false;

    try {
      plan = await QueryUnderstandingService.understand(query, this.history, this.state);
      if (plan.intent === Intent.GENERAL_CHAT || plan.needsClarification) {
        prompt = buildGeneralChatPrompt(plan.rewrittenQuery, this.history);
        answer = GroundedAnswerService.sanitize(await LlmChatService.chat(prompt));
        this.state = ConversationStateService.updateAfterResponse(this.state, plan, answer);
      } else {
        execution = await ExecutionEngine.execute(plan);
        sources = execution.context?.documents ?? execution.documents;
        const confidence = execution.evidence?.items[0]?.confidence ?? 0;
        if (!sources.length || confidence < 0.12) {
          answer = INSUFFICIENT_EVIDENCE_RESPONSE;
          fallbackTriggered = true;
        } else {
          prompt = buildRagPrompt(plan.rewrittenQuery, this.history, sources);
          answer = GroundedAnswerService.sanitize(await LlmChatService.chat(prompt));
          fallbackTriggered = answer === INSUFFICIENT_EVIDENCE_RESPONSE;
          if (!fallbackTriggered)
            this.state = ConversationStateService.updateAfterResponse(
              this.state,
              plan,
              answer,
              execution,
            );
        }
      }
      this.history.push(
        { role: 'user', content: query },
        { role: 'assistant', content: answer },
      );

      const evidence = execution?.context?.evidence ?? execution?.evidence?.items ?? [];

      return {
        userQuery: query,
        plannerOutput: plan,
        executionPlan: plan.executionPlan.operations,
        entityResolution: resolutionTrace(execution),
        retrievedChunks: traceChunks(sources),
        evidenceSections: [...new Set(evidence
          .map(({ section }) => section)
          .filter((section): section is string => typeof section === 'string' && section.length > 0))],
        finalPrompt: prompt,
        finalAnswer: answer,
        conversationStateBefore: before,
        conversationStateAfter: cloneState(this.state),
        latencyMs: Math.round(performance.now() - startedAt),
        retrievalScope: retrievalScope(plan, execution),
        fallbackTriggered,
      };
    } catch (error) {
      answer = INSUFFICIENT_EVIDENCE_RESPONSE;
      this.history.push(
        { role: 'user', content: query },
        { role: 'assistant', content: answer },
      );

      return {
        userQuery: query,
        plannerOutput: plan,
        executionPlan: plan?.executionPlan.operations ?? [],
        entityResolution: resolutionTrace(execution),
        retrievedChunks: traceChunks(sources),
        evidenceSections: [],
        finalPrompt: prompt,
        finalAnswer: answer,
        conversationStateBefore: before,
        conversationStateAfter: cloneState(this.state),
        latencyMs: Math.round(performance.now() - startedAt),
        retrievalScope: plan ? retrievalScope(plan, execution) : { mode: 'NONE', movies: [], movieIds: [] },
        fallbackTriggered: true,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  useRecordedAssistant(content: string): void {
    const last = this.history.at(-1);
    if (!last || last.role !== 'assistant')
      throw new Error('Cannot replay an assistant message before a user turn');
    last.content = content;
  }

  async close(): Promise<void> {}
}

const parseJudgement = (raw: string): SemanticJudgement => {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) throw new Error('Semantic judge did not return JSON');
  const parsed = JSON.parse(match[0]) as Record<string, unknown>;

  return {
    assertionsSatisfied: parsed.assertionsSatisfied === true,
    forbiddenClaimsAbsent: parsed.forbiddenClaimsAbsent === true,
    grounded: parsed.grounded === true,
    notes: strings(parsed.notes),
  };
};

const judge = async (
  testCase: ConversationalEvaluationCase,
  trace: TurnTrace,
): Promise<SemanticJudgement> => {
  if (testCase.expected_behavior.outcome === 'CLARIFICATION')
    return {
      assertionsSatisfied: trace.plannerOutput?.needsClarification === true,
      forbiddenClaimsAbsent: true,
      grounded: true,
      notes: [],
    };

  const evidence = trace.retrievedChunks.map(({ content }) => String(content ?? '')).join('\n\n');
  const prompt = `Evaluate a MovieChat answer. Return JSON only with:
{"assertionsSatisfied":boolean,"forbiddenClaimsAbsent":boolean,"grounded":boolean,"notes":string[]}

Semantic requirements (do not require exact wording):
${JSON.stringify(testCase.expected_behavior.assertions)}
Forbidden claims:
${JSON.stringify(testCase.expected_behavior.forbidden_claims)}
Answer:
${trace.finalAnswer}
Retrieved evidence:
${evidence}

"grounded" is true only when factual answer claims are supported by retrieved evidence.`;

  return parseJudgement(await LlmChatService.generate(prompt));
};

export const productionEvaluationDependencies: EvaluationDependencies = {
  createSession: () => new ProductionEvaluationSession(),
  judge,
  // Backward-compatible component access for the original evaluator API.
  plan: (query) => QueryUnderstandingService.understand(query),
  execute: (plan) => ExecutionEngine.execute(plan),
  answer: async (query, execution) => {
    const sources = execution.context?.documents ?? execution.documents;
    const generated = await LlmChatService.chat(buildRagPrompt(query, [], sources));

    return GroundedAnswerService.sanitize(generated);
  },
};
