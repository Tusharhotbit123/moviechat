import type { ChatMessage, TurnOutcome, TurnOutcomeStatus } from '@/interfaces/chat';
import type { ConversationState } from '@/interfaces/conversations';
import type { ExecutionResult } from '@/interfaces/execution';
import type { RetrievedChunk } from '@/interfaces/rag';
import type { QueryPlan } from '@/interfaces/query-understanding';
import { Intent } from '@/interfaces/query-understanding';
import { logger } from '@/logger';
import { ConversationStateService } from '@/services/conversations';
import { ExecutionEngine } from '@/services/execution';
import { QueryUnderstandingService } from '@/services/query-understanding';
import { buildGeneralChatPrompt, buildRagPrompt } from './prompt.service.js';
import {
  GENERATION_FAILURE_RESPONSE,
  GroundedAnswerService,
  INSUFFICIENT_EVIDENCE_RESPONSE,
} from './grounded-answer.service.js';
import { LlmChatService } from './llm-chat.service.js';
import {
  EvidenceCoverageValidator,
  ExecutionGraphBuilder,
  GroundingValidator,
  LogicalPlanBuilder,
  LogicalPlanValidator,
  PhysicalPlanValidator,
  PromptBudgeter,
  QueryNormalizer,
  QueryOptimizer,
  SemanticFrameService,
  StructuredGenerationService,
} from '@/services/pipeline';
import { LLMFactory } from '@/services/llm';
import type { StructuredGeneration } from '@/interfaces/pipeline';

export interface TurnOrchestratorInput {
  query: string;
  history: Array<{ role: string; content: string }>;
  state: ConversationState;
  summary?: string | null;
}

export interface TurnOrchestratorOptions {
  generate?: (messages: ChatMessage[]) => Promise<string>;
}

const legacyGeneration = (answer: string): StructuredGeneration => ({
  answer: GroundedAnswerService.sanitize(answer),
  mentionedMovieIds: [],
  recommendedMovieIds: [],
  citations: [],
  confidence: 0.5,
});

const outcome = (
  status: TurnOutcomeStatus,
  input: TurnOrchestratorInput,
  plan: QueryPlan | null,
  answer: string,
  sources: RetrievedChunk[],
  execution: ExecutionResult | null,
  stateAfter: ConversationState,
  error?: unknown,
): TurnOutcome => ({
  status,
  query: input.query,
  plan,
  answer,
  sources,
  execution,
  stateBefore: input.state,
  stateAfter,
  ...(error ? { error: error instanceof Error ? error.message : String(error) } : {}),
});

const logGenerationFailure = (
  error: unknown,
  input: TurnOrchestratorInput,
  plan: QueryPlan,
  execution: ExecutionResult | null,
): void => {
  logger.error(
    {
      error,
      errorMessage: error instanceof Error ? error.message : String(error),
      query: input.query,
      intent: plan.intent,
      retrievalStrategy: plan.retrievalStrategy,
      retrievedChunks: execution?.documents.length ?? 0,
      evidenceItems: execution?.evidence?.items.length ?? 0,
    },
    'Answer generation failed after conversational planning',
  );
};

export class TurnOrchestrator {
  static async run(
    input: TurnOrchestratorInput,
    options: TurnOrchestratorOptions = {},
  ): Promise<TurnOutcome> {

    const generate = options.generate ?? ((messages) => LlmChatService.structured(messages));
    let plan: QueryPlan;

    try {
      const normalized = QueryNormalizer.normalize(input.query);

      plan = await QueryUnderstandingService.understand(
        normalized.value,
        input.history,
        input.state,
      );
    } catch (error) {
      return outcome(
        'PLANNING_FAILURE',
        input,
        null,
        INSUFFICIENT_EVIDENCE_RESPONSE,
        [],
        null,
        input.state,
        error,
      );
    }

    
    if (plan.intent === Intent.GENERAL_CHAT || plan.intent === Intent.CLARIFICATION) {
      try {
        const raw = await generate(buildGeneralChatPrompt(plan.rewrittenQuery, input.history));
        const generated = options.generate
          ? legacyGeneration(raw)
          : StructuredGenerationService.parse(raw);
        const answer = GroundedAnswerService.sanitize(generated.answer);
        const state = ConversationStateService.updateAfterResponse(
          input.state,
          plan,
          answer,
          undefined,
          generated,
        );

        return outcome(
          plan.intent === Intent.CLARIFICATION ? 'NEEDS_CLARIFICATION' : 'SUCCESS',
          input,
          plan,
          answer,
          [],
          null,
          state,
        );
      } catch (error) {
        logGenerationFailure(error, input, plan, null);

        return outcome(
          'GENERATION_FAILURE',
          input,
          plan,
          GENERATION_FAILURE_RESPONSE,
          [],
          null,
          input.state,
          error,
        );
      }
    }

    let execution: ExecutionResult;
    try {
      const frame = SemanticFrameService.fromLegacyPlan(plan);
      const logical = LogicalPlanValidator.validate(LogicalPlanBuilder.build(frame));
      const physical = PhysicalPlanValidator.validate(QueryOptimizer.optimize(logical, plan));
      const graph = ExecutionGraphBuilder.build(physical);
      execution = await ExecutionEngine.executeGraph(graph, physical, plan);
      execution.metadata = {
        ...execution.metadata,
        semanticFrame: frame,
        logicalPlan: logical,
        physicalPlan: physical,
        executionGraph: graph,
      };
    } catch (error) {
      return outcome(
        'RETRIEVAL_FAILURE',
        input,
        plan,
        INSUFFICIENT_EVIDENCE_RESPONSE,
        [],
        null,
        input.state,
        error,
      );
    }
    const entityStatus = execution.metadata.entityResolutionStatus;
    if (entityStatus === 'NEEDS_CLARIFICATION'
      || entityStatus === 'NO_ENTITY_MATCH') {
      const status = entityStatus;
      const prompt = buildGeneralChatPrompt(
        status === 'NEEDS_CLARIFICATION'
          ? `Ask the user to clarify which movie they mean.`
          : `Explain briefly that the movie could not be found.`,
        input.history,
      );
      try {
        const answer = GroundedAnswerService.sanitize(await generate(prompt));

        return outcome(
          status,
          input,
          plan,
          answer,
          [],
          execution,
          ConversationStateService.updateAfterEntityFailure(
            input.state,
            plan,
            execution,
          ),
        );
      } catch (error) {
        logGenerationFailure(error, input, plan, execution);

        return outcome(
          'GENERATION_FAILURE',
          input,
          plan,
          GENERATION_FAILURE_RESPONSE,
          [],
          execution,
          input.state,
          error,
        );
      }
    }
    const deterministicState = ConversationStateService.updateAfterExecution(
      input.state,
      plan,
      execution,
    );
    const sources = execution.context?.documents ?? execution.documents;
    const frame = SemanticFrameService.fromLegacyPlan(plan);
    const logical = LogicalPlanValidator.validate(LogicalPlanBuilder.build(frame));
    const coverage = EvidenceCoverageValidator.validate(logical, execution);
    execution.metadata = { ...execution.metadata, evidenceCoverage: coverage };
    const confidence = execution.evidence?.items[0]?.confidence ?? 0;
    if (!coverage.valid || !sources.length || confidence < 0.12)
      return outcome(
        'INSUFFICIENT_EVIDENCE',
        input,
        plan,
        INSUFFICIENT_EVIDENCE_RESPONSE,
        [],
        execution,
        deterministicState,
      );

    try {
      const initialMessages = buildRagPrompt(
        plan.rewrittenQuery,
        input.history,
        [],
        input.summary,
      );
      const budget = PromptBudgeter.budget({
        model: LLMFactory.getGateway().chatModel,
        messages: initialMessages,
        evidence: execution.evidence?.items ?? [],
      });
      const selectedIds = new Set(budget.evidence.map(({ provenance }) => provenance.chunkId));
      const budgetedSources = sources.filter(({ id }) => selectedIds.has(id));
      const budgetedHistory = budget.messages.slice(1, -1);
      const messages = buildRagPrompt(
        plan.rewrittenQuery,
        budgetedHistory,
        budgetedSources,
        input.summary,
      );
      execution.metadata = {
        ...execution.metadata,
        promptBudget: {
          model: budget.model,
          estimatedTokens: budget.estimatedTokens,
          maxInputTokens: budget.maxInputTokens,
          reservedCompletionTokens: budget.reservedCompletionTokens,
          truncated: budget.truncated,
        },
      };
      const raw = await generate(messages);
      const generated = options.generate
        ? legacyGeneration(raw)
        : StructuredGenerationService.parse(raw);
      const grounding = GroundingValidator.validate(generated, execution);
      execution.metadata = { ...execution.metadata, grounding };
      if (!grounding.valid)
        return outcome(
          'INSUFFICIENT_EVIDENCE',
          input,
          plan,
          INSUFFICIENT_EVIDENCE_RESPONSE,
          budgetedSources,
          execution,
          deterministicState,
        );
      const answer = GroundedAnswerService.sanitize(generated.answer);
      if (!answer || answer === INSUFFICIENT_EVIDENCE_RESPONSE)
        return outcome(
          'INSUFFICIENT_EVIDENCE',
          input,
          plan,
          INSUFFICIENT_EVIDENCE_RESPONSE,
          budgetedSources,
          execution,
          deterministicState,
        );
      const state = ConversationStateService.updateAfterAssistantResponse(
        deterministicState,
        plan,
        answer,
        execution,
        generated,
      );

      return outcome('SUCCESS', input, plan, answer, budgetedSources, execution, state);
    } catch (error) {
      logGenerationFailure(error, input, plan, execution);

      return outcome(
        'GENERATION_FAILURE',
        input,
        plan,
        GENERATION_FAILURE_RESPONSE,
        sources,
        execution,
        deterministicState,
        error,
      );
    }
  }
}
