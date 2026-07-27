import { env } from '@/config';
import { QueryPlannerError } from '@/exceptions';
import { logger } from '@/logger';
import { LLMFactory } from '@/services/llm';
import { HeuristicRouterService } from './heuristic-router.service.js';
import {
  INTENT_LABELS,
  Intent,
  queryPlanSchema,
  queryPlanShapeSchema,
  type QueryPlan,
} from '@/interfaces/query-understanding';
import { PlannerPromptRenderer } from './planner-prompt-renderer.service.js';
import type { ConversationState } from '@/interfaces/conversations';
import { QueryPlanValidator } from './query-plan-validator.service.js';
import type { ResolvedConversationReferences } from './conversation-reference-resolver.service.js';
import { PlannerEntitySanitizer } from './planner-entity-sanitizer.service.js';
import { z } from 'zod';
import type { SemanticFrame } from '@/interfaces/pipeline';
import { LogicalPlanBuilder, LogicalPlanValidator, QueryOptimizer } from '@/services/pipeline';

interface PlannerResponse {
  content: string;
  usage: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
}

const RETRY_DELAY_MS = 300;
const delay = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

const semanticFrameSchema: z.ZodType<SemanticFrame> = z.object({
  intent: z.nativeEnum(Intent),
  requestedEntities: z.array(z.string().min(1)).max(20),
  requestedEvidence: z.array(z.string().min(1)).max(20),
  constraints: z.object({
    filters: queryPlanShapeSchema.shape.filters,
    limit: z.number().int().positive().optional(),
  }).strict(),
  comparisonTargets: z.array(z.string().min(1)).max(20),
  followUpReferences: z.array(z.string()).max(20),
  aggregation: z.union([
    z.object({ type: z.literal('COUNT') }).strict(),
    z.object({ type: z.literal('GROUP_BY'), field: z.string().min(1) }).strict(),
  ]).nullable(),
  sorting: z.object({
    field: z.string().min(1),
    direction: z.enum(['asc', 'desc']),
  }).strict().nullable(),
  needsClarification: z.boolean(),
  rewrittenQuery: z.string().min(1),
}).strict();

export class QueryPlannerService {
  static async plan(
    query: string,
    conversation?: unknown,
    conversationState?: ConversationState | string,
    references?: ResolvedConversationReferences,
  ): Promise<QueryPlan> {
    const startedAt = performance.now();

    for (let malformedAttempt = 0; malformedAttempt <= 1; malformedAttempt += 1) {
      try {
        const response = await QueryPlannerService.requestWithTransientRetry(
          query,
          conversation,
          conversationState,
          references,
        );
        const plan = QueryPlanValidator.normalize(
          PlannerEntitySanitizer.sanitize(
            QueryPlannerService.applyReferences(
              QueryPlannerService.normalizeWithState(
                QueryPlannerService.parse(response.content),
                conversationState,
              ),
              query,
              references,
            ),
            query,
          ),
        );
        logger.info(
          {
            durationMs: Math.round(performance.now() - startedAt),
            model: LLMFactory.getGateway().plannerModel,
            intent: plan.intent,
            promptTokens: response.usage.promptTokens,
            completionTokens: response.usage.completionTokens,
            totalTokens: response.usage.totalTokens,
          },
          'LLM query planning completed',
        );

        return plan;
      } catch (error) {
        const malformed =
          error instanceof QueryPlannerError && error.code === 'PLANNER_MALFORMED_RESPONSE';
        if (malformed && malformedAttempt === 0) {
          logger.warn(
            { model: LLMFactory.getGateway().plannerModel },
            'Retrying malformed query plan once',
          );
          continue;
        }

        const fallback = QueryPlanValidator.normalize(
          PlannerEntitySanitizer.sanitize(
            QueryPlannerService.applyReferences(
              QueryPlannerService.fallback(query, conversationState),
              query,
              references,
            ),
            query,
          ),
        );
        logger.warn(
          {
            durationMs: Math.round(performance.now() - startedAt),
            model: LLMFactory.getGateway().plannerModel,
            fallbackIntent: fallback.intent,
            error,
          },
          'LLM query planning failed; using minimal heuristic plan',
        );

        return fallback;
      }
    }

    return QueryPlanValidator.normalize(
      PlannerEntitySanitizer.sanitize(
        QueryPlannerService.fallback(query, conversationState),
        query,
      ),
    );
  }

  private static async requestWithTransientRetry(
    query: string,
    conversation?: unknown,
    conversationState?: unknown,
    references?: ResolvedConversationReferences,
  ): Promise<PlannerResponse> {



    const renderedPrompt = PlannerPromptRenderer.render(
      QueryPlannerService.promptTemplate(),
      { query, conversation, conversationState, resolvedReferences: references },
    );

    for (let attempt = 0; attempt <= 1; attempt += 1) {
      try {
        return await LLMFactory.getGateway().jsonChat({
          messages: [
            { role: 'system', content: renderedPrompt },
            { role: 'user', content: query },
          ],
          maxTokens: 500,
          timeoutMs: env.LLM_PLANNER_TIMEOUT_MS,
        });
      } catch (error) {
        const retryable = error instanceof QueryPlannerError && error.retryable;
        if (!retryable || attempt === 1) throw error;
        
        await delay(RETRY_DELAY_MS * 2 ** attempt);
      }
    }

    throw new QueryPlannerError(
      'PLANNER_NETWORK_ERROR',
      'Groq planner request failed',
      true,
    );
  }

  private static parse(content: string): QueryPlan {
    if (!content)
      throw new QueryPlannerError(
        'PLANNER_MALFORMED_RESPONSE',
        'Planner returned empty content',
        false,
      );

    try {
      const raw = JSON.parse(content) as unknown;
      const semantic = semanticFrameSchema.safeParse(raw);
      if (semantic.success)
        return QueryPlannerService.compileSemanticFrame(semantic.data);
      if (raw && typeof raw === 'object') {
        const candidate = raw as Record<string, unknown>;
        if (candidate.intent === Intent.SECTION_QUERY) candidate.retrievalStrategy = 'SECTION';
      }

      return queryPlanShapeSchema.parse(raw);
    } catch (error) {
      throw new QueryPlannerError(
        'PLANNER_MALFORMED_RESPONSE',
        'Planner returned invalid QueryPlan JSON',
        false,
        { cause: error },
      );
    }
  }

  private static compileSemanticFrame(frame: SemanticFrame): QueryPlan {
    const seed: QueryPlan = {
      intent: frame.intent,
      entities: frame.requestedEntities,
      section: frame.intent === Intent.SECTION_QUERY
        ? frame.requestedEvidence[0] ?? null : null,
      filters: frame.constraints.filters,
      retrievalStrategy: 'NONE',
      needsClarification: frame.needsClarification,
      rewrittenQuery: frame.rewrittenQuery,
      executionPlan: { operations: [] },
    };
    const logical = LogicalPlanValidator.validate(LogicalPlanBuilder.build(frame));
    const physical = QueryOptimizer.optimize(logical, seed);

    return QueryPlanValidator.normalize({
      ...seed,
      retrievalStrategy: physical.strategy,
      executionPlan: { operations: physical.operations },
    });
  }

  private static fallback(query: string, state?: ConversationState | string): QueryPlan {
    if (!state || typeof state === 'string' || !state.activeMovie)
      return HeuristicRouterService.fallback(query);
    const explicit = HeuristicRouterService.route(query);
    if (explicit?.intent === Intent.SECTION_QUERY) {
      return QueryPlanValidator.normalize(queryPlanSchema.parse({
        ...explicit,
        entities: [state.activeMovie],
        rewrittenQuery: `${query.trim()} regarding ${state.activeMovie}`,
        executionPlan: { operations: [{ type: 'ENTITY_LOOKUP', entity: state.activeMovie }, { type: 'VECTOR_SEARCH' }] },
      }));
    }
    const sectionByTopic: Partial<Record<ConversationState['activeTopic'], string>> = {
      ENDING: 'ending', PLOT: 'plot', THEMES: 'themes', CAST: 'cast', CHARACTERS: 'characters',
      MUSIC: 'music', RECEPTION: 'reception', AWARDS: 'awards', LEGACY: 'legacy',
      DIRECTOR: 'director', MOVIE_QUALITY: 'quality', PRODUCTION: 'production',
    };
    const section = sectionByTopic[state.activeTopic] ?? null;

    return QueryPlanValidator.normalize(queryPlanSchema.parse({
      intent: section ? 'SECTION_QUERY' : 'MOVIE_FACT',
      entities: [state.activeMovie],
      section,
      filters: {},
      retrievalStrategy: section ? 'SECTION' : 'HYBRID',
      needsClarification: false,
      rewrittenQuery: `${query.trim()} regarding ${state.activeMovie}${section ? ` (${section})` : ''}`,
      executionPlan: { operations: [{ type: 'ENTITY_LOOKUP', entity: state.activeMovie }, { type: 'VECTOR_SEARCH' }] },
    }));
  }

  private static normalizeWithState(plan: QueryPlan, state?: ConversationState | string): QueryPlan {
    if (!state || typeof state === 'string' || !state.activeMovie) return plan;
    const hasRetrieval = plan.executionPlan.operations.length > 0;
    if (plan.intent !== Intent.GENERAL_CHAT || !hasRetrieval || state.activeTopic === 'GENERAL') return plan;
    const sectionByTopic: Partial<Record<ConversationState['activeTopic'], string>> = {
      ENDING: 'ending', PLOT: 'plot', THEMES: 'themes', CAST: 'cast', CHARACTERS: 'characters',
      MUSIC: 'music', RECEPTION: 'reception', AWARDS: 'awards', LEGACY: 'legacy',
      DIRECTOR: 'director', MOVIE_QUALITY: 'quality', PRODUCTION: 'production',
    };
    const section = sectionByTopic[state.activeTopic];
    if (!section) return plan;

    return QueryPlanValidator.normalize({
      ...plan,
      intent: Intent.SECTION_QUERY,
      entities: plan.entities.length ? plan.entities : [state.activeMovie],
      section,
      retrievalStrategy: 'SECTION',
      needsClarification: false,
    });
  }

  private static applyReferences(
    plan: QueryPlan,
    query: string,
    references?: ResolvedConversationReferences,
  ): QueryPlan {
    if (!references?.detected) return plan;
    if (references.ambiguous)
      return QueryPlanValidator.normalize({
        ...plan,
        intent: Intent.CLARIFICATION,
        entities: [],
        section: null,
        filters: {},
        retrievalStrategy: 'NONE',
        needsClarification: true,
        rewrittenQuery: query.trim(),
        executionPlan: { operations: [] },
      });
    if (!references.entities.length) return plan;
    const intent = plan.intent === Intent.CLARIFICATION || plan.intent === Intent.GENERAL_CHAT
      ? Intent.MOVIE_FACT : plan.intent;
    const entities = [
      ...references.entities,
      ...plan.entities.filter((entity) =>
        !references.entities.some((reference) =>
          reference.toLocaleLowerCase() === entity.toLocaleLowerCase())),
    ];

    return QueryPlanValidator.normalize({
      ...plan,
      intent,
      entities,
      section: intent === Intent.SECTION_QUERY ? plan.section : null,
      needsClarification: false,
      rewrittenQuery: `${query.trim()} regarding ${entities.join(' and ')}`,
    });
  }

  private static systemPrompt(): string {
    return `You are a movie semantic parser. Return one valid JSON object and nothing else.
Required keys: intent, requestedEntities, requestedEvidence, constraints, comparisonTargets, followUpReferences, aggregation, sorting, needsClarification, rewrittenQuery.
Allowed intents: ${INTENT_LABELS.join(', ')}.
Never choose retrieval strategies or execution operations. Those are produced deterministically downstream.

Intent definitions, in priority order:
- GENERAL_CHAT: greetings or casual conversation.
- COMPARISON: compare two or more movies.
- RECOMMENDATION: suggest movies based on preferences.
- DISCOVERY: search for movies matching criteria, such as "sci-fi movies from 2020", "movies directed by Nolan", or "horror movies under 2 hours".
- SECTION_QUERY: ask about a specific aspect such as ending, plot, themes, characters, cast, director, music, soundtrack, awards, ratings, box office, reception, reviews, or legacy.
- MOVIE_FACT: request information about one or more specific movies that is not a comparison or section query.
- CLARIFICATION: use ONLY when the request cannot be understood. Do not use it merely because details or filters are absent.

requestedEntities must include every explicitly named movie that is the subject of the request. People, genres, years, languages, franchises, and other constraints belong in constraints.filters, not requestedEntities.
requestedEntities must never contain instruction words or imperative verbs. Words such as "Give", "Provide", "Walk", "Summarize", "Explain", and "Tell" are not entities merely because they are capitalized at the start of a sentence.
Emit only the complete proper name, never a command token split from it. Preserve command-like words when they are part of a complete title, such as "Walk the Line".
Examples:
- "Give me the themes of The Matrix" has entities ["The Matrix"], never ["The Matrix","Give"].
- "Explain Interstellar" has entities ["Interstellar"], never ["Interstellar","Explain"].
- "Summarize Memento" has entities ["Memento"], never ["Memento","Summarize"].
- "Tell me about Her" has entities ["Her"], never ["Her","Tell"].
- "Who composed the score for Interstellar?" has entities ["Interstellar"].
The current user query is authoritative for intent and requested evidence. Never let activeTopic override a clear new request. Use activeTopic only when the current query is genuinely ambiguous about what aspect is being discussed.
ConversationState is authoritative for omitted entity references. Resolve it/that from activeMovie or the most recent single-item list; resolve them from lastAssistantMovies, lastRecommendation, or lastComparedMovies; resolve first/second/other by ordered position in those lists. Ask for clarification only when state and recent conversation leave multiple genuinely unresolved referents.
Merge resolved conversation references with every explicitly named entity; never replace or discard explicit entities. For example, if "this movie" resolves to "The Lord of the Rings: The Fellowship of the Ring", then "Compare this movie with Interstellar" is COMPARISON with both entities and one ENTITY_LOOKUP for each.
lastRecommendation is the ordered list of movies most recently recommended by the assistant. lastAssistantMovies is the ordered movie list most recently introduced by the assistant. lastComparedMovies is the ordered comparison set. Recent conversation supplies wording context while these fields supply resolved referents.
If the current question evaluates an aspect represented by activeTopic, preserve that aspect. For example, with activeTopic ENDING, "So it is good?" means "Is the ending of activeMovie good?", not "Is activeMovie good?".
For recommendation and whole-movie evaluation questions, plan for reception, themes, strengths, criticisms, and legacy; represent this with the existing RECOMMENDATION intent for discovery or section "quality" for evaluating a known movie. Do not inherit an unrelated prior section.
Map topics to minimum evidence needs when choosing section and operations: ENDING => plot/themes; MOVIE_QUALITY => reception/legacy; CHARACTERS => cast/plot; DIRECTOR => summary; MUSIC => music.
Never classify a question about activeMovie or activeTopic as GENERAL_CHAT. GENERAL_CHAT must have no entities and an empty operations array.
Use section "ending" for ending evaluations, "director" for director questions, "music" for soundtrack/score questions, "characters" for character questions, and "quality" for whole-movie quality evaluations.
requestedEvidence is an array of required evidence sections, otherwise [].
constraints must be {"filters":{...}} and may include a positive "limit".
comparisonTargets contains the ordered movie targets for comparisons, otherwise [].
followUpReferences records reference expressions such as "it", "that", or "the first one", otherwise [].
aggregation is null or {"type":"COUNT"} / {"type":"GROUP_BY","field":"..."}.
sorting is null or {"field":"rating|release_date|runtime|popularity|title","direction":"asc|desc"}.
needsClarification is true if and only if intent is CLARIFICATION.
rewrittenQuery is a standalone retrieval query preserving every explicit constraint.
Never answer the question. Never provide movie facts.`;
  }

  private static promptTemplate(): string {
    return `${QueryPlannerService.systemPrompt()}

Conversation:
{{conversation}}

ConversationState:
{{conversationState}}

ResolvedReferences:
{{resolvedReferences}}

User Query:
{{query}}`;
  }
}
