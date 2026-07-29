import { env } from '@/config';
import {
  reasoningInputSchema,
  reasoningPlanSchema,
  type MovieQueryIR,
  type ReasoningInput,
  type ReasoningPlan,
} from '@/interfaces/query-understanding';
import { logger } from '@/logger';
import { LLMFactory } from '@/services/llm';

export interface ReasoningPlanGenerator {
  generate(input: ReasoningInput, prompt: string): Promise<string>;
}

export interface ReasoningSpan {
  setAttribute(name: string, value: string | number | boolean): void;
  recordException(error: unknown): void;
  end(): void;
}

export interface ReasoningTracer {
  startSpan(name: string): ReasoningSpan;
}

const noOpTracer: ReasoningTracer = {
  startSpan: () => ({
    setAttribute: () => undefined,
    recordException: () => undefined,
    end: () => undefined,
  }),
};

const entitiesOf = (ir: MovieQueryIR) =>
  [ir.primaryEntity, ...ir.secondaryEntities]
    .filter((entity): entity is NonNullable<typeof entity> => Boolean(entity));

const knowledgeFor = (ir: MovieQueryIR): string[] => {
  if (ir.task === 'COMPARISON')
    return ['metadata', 'story', 'characters', 'themes', 'critical reception', 'cultural impact'];
  if (['RECOMMENDATION', 'LIST_RECOMMENDATION', 'SIMILAR_MOVIES', 'RANKING'].includes(ir.task))
    return ['genre', 'themes', 'ratings', 'popularity', 'awards', 'user preferences'];
  if (ir.task === 'EXPLANATION' || ir.task === 'ANALYSIS'
    || ir.task === 'WHY_QUESTION' || ir.task === 'HOW_QUESTION')
    return [ir.section ?? 'plot', 'characters', 'themes', 'timeline'];
  if (ir.properties?.length)
    return ir.properties.map((property) => property.toLocaleLowerCase());
  if (ir.property) return [ir.property.toLocaleLowerCase()];
  if (ir.section) return [ir.section.toLocaleLowerCase()];

  return ir.task === 'GENERAL_CHAT' ? ['conversation context'] : ['movie facts'];
};

export class DeterministicReasoningStrategy {
  static plan(input: ReasoningInput): ReasoningPlan {
    const ir = input.semanticIntent;
    const followUp = ir.conversation.dependency === 'FOLLOW_UP';
    const recommendation = [
      'RECOMMENDATION', 'LIST_RECOMMENDATION', 'SIMILAR_MOVIES',
    ].includes(ir.task);
    const comparison = ir.task === 'COMPARISON';
    const analytical = [
      'EXPLANATION', 'ANALYSIS', 'WHY_QUESTION', 'HOW_QUESTION', 'SUMMARY',
    ].includes(ir.task);
    const ranking = ir.task === 'RANKING'
      || (followUp && /\b(?:choose|watch first|best|better)\b/i.test(input.rewrittenQuery));
    const noRetrieval = ['GENERAL_CHAT', 'CLARIFICATION'].includes(ir.task);
    const directProperty = ['PROPERTY_LOOKUP', 'ENTITY_LOOKUP'].includes(ir.task);
    const goal = ranking ? 'RANK'
      : comparison ? 'COMPARE'
        : recommendation ? 'RECOMMEND'
          : analytical ? 'EXPLAIN'
            : followUp ? 'FOLLOW_UP'
              : ir.task === 'DISCOVERY' ? 'SEARCH'
                : ir.task === 'OPINION' ? 'DISCUSS' : 'FACT_LOOKUP';
    const reasoningType = comparison ? 'COMPARATIVE'
      : recommendation || ranking ? 'RECOMMENDATION'
        : analytical ? 'ANALYTICAL'
          : noRetrieval || followUp ? 'CONVERSATIONAL' : 'DIRECT';
    const executors: ReasoningPlan['executionPlan']['executors'] = noRetrieval
      ? ['MovieExplanationExecutor']
      : comparison
        ? ['MetadataExecutor', 'ComparisonExecutor']
        : recommendation || ranking || ir.task === 'DISCOVERY'
          ? ['MetadataExecutor', 'RecommendationExecutor']
          : ir.property === 'CAST'
            ? ['CastExecutor']
            : ir.property === 'DIRECTOR'
              ? ['DirectorExecutor']
              : directProperty
                ? ['MetadataExecutor']
                : analytical
                  ? ['MovieExplanationExecutor', 'SearchExecutor']
                  : ['SearchExecutor'];
    const retrievalStrategy = noRetrieval ? 'NONE'
      : directProperty ? 'METADATA'
        : comparison ? 'HYBRID'
          : recommendation || ranking || ir.task === 'DISCOVERY' ? 'CATALOG'
            : analytical ? 'HYBRID' : 'VECTOR';
    const requiredKnowledge = knowledgeFor(ir);
    const plan = {
      goal,
      reasoningType,
      confidence: Math.min(ir.confidence, followUp ? 0.94 : 0.98),
      requiresRetrieval: !noRetrieval,
      requiresReasoning: comparison || recommendation || ranking || analytical
        || ir.task === 'OPINION',
      answerStyle: comparison ? 'COMPARISON'
        : ranking || recommendation ? 'RANKING'
          : analytical ? 'DETAILED'
            : ir.task === 'OPINION' || followUp ? 'DISCUSSION' : 'SHORT',
      reasoningSteps: directProperty
        ? ['Resolve the requested entity', 'Read the requested metadata property']
        : comparison
          ? ['Resolve every comparison target', 'Collect consistent comparison dimensions', 'Synthesize a grounded verdict']
          : recommendation || ranking
            ? ['Apply user constraints', 'Rank eligible movies', 'Justify each selected result']
            : analytical
              ? ['Collect relevant evidence', 'Organize evidence by the requested concept', 'Synthesize an explanation']
              : noRetrieval
                ? ['Respond from conversation context']
                : ['Resolve entities', 'Collect relevant movie evidence'],
      requiredKnowledge,
      entities: input.entities,
      executionPlan: {
        executors,
        ...(ranking || recommendation ? { rankingStrategy: ranking
          ? 'User Preference' : 'Popularity and User Preference' } : {}),
        retrievalStrategy,
        ...(executors.length > 1 ? { mergeStrategy: comparison
          ? 'DIMENSION_ALIGNED' : 'EVIDENCE_PRIORITY' } : {}),
      },
    };

    return reasoningPlanSchema.parse(plan);
  }
}

const defaultGenerator: ReasoningPlanGenerator = {
  generate: async (_input, prompt) => {
    const response = await LLMFactory.getPlannerGateway().jsonChat({
      messages: [
        { role: 'system', content: ReasoningPlanner.systemPrompt() },
        { role: 'user', content: prompt },
      ],
      maxTokens: 1_200,
      timeoutMs: env.LLM_PLANNER_TIMEOUT_MS,
    });

    return response.content;
  },
};

const deterministicTasks = new Set<MovieQueryIR['task']>([
  'GENERAL_CHAT',
  'MOVIE_FACT',
  'ENTITY_LOOKUP',
  'PROPERTY_LOOKUP',
  'SECTION_QUERY',
  'LIST_RECOMMENDATION',
  'DISCOVERY',
  'RANKING',
  'SUMMARY',
  'CLARIFICATION',
]);

const deterministicProperties = new Set([
  'COUNT', 'LIST', 'FILTER', 'SORT', 'RANK', 'BUDGET', 'RUNTIME',
  'BOX_OFFICE', 'AWARDS', 'CAST', 'DIRECTOR', 'TIMELINE',
  'FRANCHISE', 'SEQUELS', 'PREQUELS', 'RELEASE_DATE', 'GENRES',
]);

export class ReasoningPlanner {
  static async plan(
    value: ReasoningInput,
    dependencies: {
      generator?: ReasoningPlanGenerator;
      tracer?: ReasoningTracer;
    } = {},
  ): Promise<ReasoningPlan> {
    const input = reasoningInputSchema.parse(value);
    const startedAt = performance.now();
    const span = (dependencies.tracer ?? noOpTracer)
      .startSpan('moviechat.reasoning_planner.plan');
    span.setAttribute('semantic.task', input.semanticIntent.task);
    const deterministic = DeterministicReasoningStrategy.plan(input);
    const plannerBypass = deterministicTasks.has(input.semanticIntent.task)
      || [input.semanticIntent.property, ...(input.semanticIntent.properties ?? [])]
        .some((property) =>
          typeof property === 'string'
          && deterministicProperties.has(property.toLocaleUpperCase()));
    if ((env.NODE_ENV === 'test' && !dependencies.generator) || plannerBypass) {
      span.setAttribute('planner.mode', 'deterministic_bypass');
      span.end();
      logger.info({
        plannerBypass: true,
        task: input.semanticIntent.task,
        property: input.semanticIntent.property,
        plannerRetries: 0,
        plannerFallback: false,
        plannerLatencyMs: Math.round(performance.now() - startedAt),
      }, 'Reasoning Planner bypassed for deterministic query');

      return deterministic;
    }

    const generator = dependencies.generator ?? defaultGenerator;
    try {
      const output = await generator.generate(
        input,
        ReasoningPlanner.renderInput(input),
      );
      const parsed = reasoningPlanSchema.parse(JSON.parse(output));
      span.setAttribute('planner.mode', 'llm');
      span.setAttribute('planner.retry_count', 0);
      ReasoningPlanner.log(input, parsed, startedAt, 0);
      span.end();

      return parsed;
    } catch (error) {
      span.recordException(error);
      span.setAttribute('planner.mode', 'deterministic_fallback');
      ReasoningPlanner.log(input, deterministic, startedAt, 0);
      span.end();
      logger.warn({
        error,
        plannerBypass: false,
        plannerRetries: 0,
        plannerFallback: true,
      }, 'Reasoning Planner used deterministic fallback');

      return deterministic;
    }
  }

  static systemPrompt(): string {
    return `You are the reasoning planner for a movie assistant.
Never answer the user's question.
Never emit user-facing prose or explain hidden chain-of-thought.
Select only a high-level workflow strategy.
Return one strict JSON object matching the supplied ReasoningPlan shape, with no markdown and no extra keys.
The output is consumed by downstream execution systems.`;
  }

  private static renderInput(input: ReasoningInput): string {
    return `ReasoningPlan schema:
goal: EXPLAIN|RECOMMEND|COMPARE|RANK|DISCUSS|FOLLOW_UP|SEARCH|FACT_LOOKUP
reasoningType: DIRECT|ANALYTICAL|COMPARATIVE|RECOMMENDATION|CONVERSATIONAL
confidence: number 0..1
requiresRetrieval: boolean
requiresReasoning: boolean
answerStyle: SHORT|DETAILED|COMPARISON|RANKING|DISCUSSION
reasoningSteps: string[]
requiredKnowledge: string[]
entities: ResolvedEntity[]
executionPlan: {executors: Executor[], rankingStrategy?: string, retrievalStrategy?: NONE|METADATA|VECTOR|HYBRID|GRAPH|CATALOG, mergeStrategy?: string}

INPUT:
${JSON.stringify(input)}`;
  }

  private static log(
    input: ReasoningInput,
    plan: ReasoningPlan,
    startedAt: number,
    retryCount: number,
  ): void {
    logger.info({
      originalQuery: input.originalQuery,
      resolvedQuery: input.rewrittenQuery,
      semanticIntent: input.semanticIntent.task,
      reasoningGoal: plan.goal,
      reasoningType: plan.reasoningType,
      executorsSelected: plan.executionPlan.executors,
      retrievalStrategy: plan.executionPlan.retrievalStrategy,
      rankingStrategy: plan.executionPlan.rankingStrategy ?? null,
      answerStyle: plan.answerStyle,
      latencyMs: Math.round(performance.now() - startedAt),
      confidence: plan.confidence,
      retryCount,
    }, 'Reasoning planning completed');
  }
}

export const reasoningInputFrom = (
  ir: MovieQueryIR,
  conversationContext: ReasoningInput['conversationContext'],
  previousReasoning?: ReasoningPlan,
): ReasoningInput => ({
  originalQuery: ir.originalQuery,
  rewrittenQuery: ir.normalizedQuery,
  semanticIntent: ir,
  entities: entitiesOf(ir),
  conversationContext,
  ...(previousReasoning ? { previousReasoning } : {}),
});
