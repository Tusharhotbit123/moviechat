import type { ChatMessage, TurnOutcome, TurnOutcomeStatus } from '@/interfaces/chat';
import type { ConversationState } from '@/interfaces/conversations';
import type { ExecutionResult } from '@/interfaces/execution';
import type { RetrievedChunk } from '@/interfaces/rag';
import type { QueryPlan } from '@/interfaces/query-understanding';
import { Intent } from '@/interfaces/query-understanding';
import { ConversationStateService } from '@/services/conversations';
import { ExecutionEngine } from '@/services/execution';
import { QueryUnderstandingService } from '@/services/query-understanding';
import { buildGeneralChatPrompt, buildRagPrompt } from './prompt.service.js';
import {
  GroundedAnswerService,
  INSUFFICIENT_EVIDENCE_RESPONSE,
} from './grounded-answer.service.js';
import { LlmChatService } from './llm-chat.service.js';

export interface TurnOrchestratorInput {
  query: string;
  history: Array<{ role: string; content: string }>;
  state: ConversationState;
  summary?: string | null;
}

export interface TurnOrchestratorOptions {
  generate?: (messages: ChatMessage[]) => Promise<string>;
}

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

export class TurnOrchestrator {
  static async run(
    input: TurnOrchestratorInput,
    options: TurnOrchestratorOptions = {},
  ): Promise<TurnOutcome> {

    const generate = options.generate ?? (async (messages) => {
      let answer = '';
      for await (const token of LlmChatService.stream(messages)) answer += token;

      return answer;
    });
    let plan: QueryPlan;

    try {
      plan = await QueryUnderstandingService.understand(
        input.query,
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
        const answer = GroundedAnswerService.sanitize(await generate(
          buildGeneralChatPrompt(plan.rewrittenQuery, input.history),
        ));
        const state = ConversationStateService.updateAfterResponse(
          input.state,
          plan,
          answer,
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
        return outcome(
          'GENERATION_FAILURE',
          input,
          plan,
          INSUFFICIENT_EVIDENCE_RESPONSE,
          [],
          null,
          input.state,
          error,
        );
      }
    }

    let execution: ExecutionResult;
    try {
      execution = await ExecutionEngine.execute(plan);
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
        return outcome(
          'GENERATION_FAILURE',
          input,
          plan,
          INSUFFICIENT_EVIDENCE_RESPONSE,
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
    const confidence = execution.evidence?.items[0]?.confidence ?? 0;
    if (!sources.length || confidence < 0.12)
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
      const answer = GroundedAnswerService.sanitize(await generate(
        buildRagPrompt(
          plan.rewrittenQuery,
          input.history,
          sources,
          input.summary,
        ),
      ));
      if (!answer || answer === INSUFFICIENT_EVIDENCE_RESPONSE)
        return outcome(
          'INSUFFICIENT_EVIDENCE',
          input,
          plan,
          INSUFFICIENT_EVIDENCE_RESPONSE,
          sources,
          execution,
          deterministicState,
        );
      const state = ConversationStateService.updateAfterAssistantResponse(
        deterministicState,
        plan,
        answer,
        execution,
      );

      return outcome('SUCCESS', input, plan, answer, sources, execution, state);
    } catch (error) {
      return outcome(
        'GENERATION_FAILURE',
        input,
        plan,
        INSUFFICIENT_EVIDENCE_RESPONSE,
        sources,
        execution,
        deterministicState,
        error,
      );
    }
  }
}
