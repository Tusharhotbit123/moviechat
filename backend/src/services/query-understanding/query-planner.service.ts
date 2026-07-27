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

    return QueryPlanValidator.normalize({
      ...plan,
      intent,
      entities: references.entities,
      section: intent === Intent.SECTION_QUERY ? plan.section : null,
      needsClarification: false,
      rewrittenQuery: `${query.trim()} regarding ${references.entities.join(' and ')}`,
    });
  }

  private static systemPrompt(): string {
    return `You are a movie retrieval query planner. Return one valid JSON object and nothing else.
Required keys: intent, entities, section, filters, retrievalStrategy, needsClarification, rewrittenQuery, executionPlan.
Allowed intents: ${INTENT_LABELS.join(', ')}.
Allowed retrievalStrategy values: NONE, HYBRID, SECTION, COMPARISON, CATALOG, AGGREGATE.

Intent definitions, in priority order:
- GENERAL_CHAT: greetings or casual conversation.
- COMPARISON: compare two or more movies.
- RECOMMENDATION: suggest movies based on preferences.
- DISCOVERY: search for movies matching criteria, such as "sci-fi movies from 2020", "movies directed by Nolan", or "horror movies under 2 hours".
- SECTION_QUERY: ask about a specific aspect such as ending, plot, themes, characters, cast, director, music, soundtrack, awards, ratings, box office, reception, reviews, or legacy.
- MOVIE_FACT: request information about one or more specific movies that is not a comparison or section query.
- CLARIFICATION: use ONLY when the request cannot be understood. Do not use it merely because details or filters are absent.

entities must include every explicitly named movie, person, franchise, genre, or organization that is the subject or constraint of the request.
entities must never contain instruction words or imperative verbs. Words such as "Give", "Provide", "Walk", "Summarize", "Explain", and "Tell" are not entities merely because they are capitalized at the start of a sentence.
Emit only the complete proper name, never a command token split from it. Preserve command-like words when they are part of a complete title, such as "Walk the Line".
Examples:
- "Give me the themes of The Matrix" has entities ["The Matrix"], never ["The Matrix","Give"].
- "Explain Interstellar" has entities ["Interstellar"], never ["Interstellar","Explain"].
- "Summarize Memento" has entities ["Memento"], never ["Memento","Summarize"].
- "Tell me about Her" has entities ["Her"], never ["Her","Tell"].
- "Who composed the score for Interstellar?" has entities ["Interstellar"].
The current user query is authoritative for intent and requested evidence. Never let activeTopic override a clear new request. Use activeTopic only when the current query is genuinely ambiguous about what aspect is being discussed.
ConversationState is authoritative for omitted entity references. Resolve it/that from activeMovie or the most recent single-item list; resolve them from lastAssistantMovies, lastRecommendation, or lastComparedMovies; resolve first/second/other by ordered position in those lists. Ask for clarification only when state and recent conversation leave multiple genuinely unresolved referents.
lastRecommendation is the ordered list of movies most recently recommended by the assistant. lastAssistantMovies is the ordered movie list most recently introduced by the assistant. lastComparedMovies is the ordered comparison set. Recent conversation supplies wording context while these fields supply resolved referents.
If the current question evaluates an aspect represented by activeTopic, preserve that aspect. For example, with activeTopic ENDING, "So it is good?" means "Is the ending of activeMovie good?", not "Is activeMovie good?".
For recommendation and whole-movie evaluation questions, plan for reception, themes, strengths, criticisms, and legacy; represent this with the existing RECOMMENDATION intent for discovery or section "quality" for evaluating a known movie. Do not inherit an unrelated prior section.
Map topics to minimum evidence needs when choosing section and operations: ENDING => plot/themes; MOVIE_QUALITY => reception/legacy; CHARACTERS => cast/plot; DIRECTOR => summary; MUSIC => music.
Never classify a question about activeMovie or activeTopic as GENERAL_CHAT. GENERAL_CHAT must have no entities and an empty operations array.
Use section "ending" for ending evaluations, "director" for director questions, "music" for soundtrack/score questions, "characters" for character questions, and "quality" for whole-movie quality evaluations.
section is the requested section, otherwise null.
filters contains only explicit constraints, otherwise {}.
needsClarification is true if and only if intent is CLARIFICATION.
rewrittenQuery is a standalone retrieval query preserving every explicit constraint.

executionPlan must be {"operations": [...]} and describes HOW to fulfill the query. Supported operations:
- {"type":"VECTOR_SEARCH"}: semantic retrieval for explanations, summaries, plots, reviews, themes, or opinions.
- {"type":"ENTITY_LOOKUP","entity":"..."}: retrieve an explicitly named entity.
- {"type":"CATALOG_SCAN"}: enumerate the structured catalog.
- {"type":"METADATA_FILTER", ...}: filter by genre, language, year, runtime, director, actor, country, certification, award, or collection. Numeric ranges use gt, gte, lt, or lte.
- {"type":"SORT","field":"rating|release_date|runtime|popularity|title","direction":"asc|desc"}.
- {"type":"LIMIT","limit":10}.
- {"type":"COUNT"}.
- {"type":"GROUP_BY","field":"decade|genre|language|year|director|country|certification"}.

Execution rules:
- Every query must contain executionPlan, even if operations is empty for general chat or clarification.
- Multiple operations may be combined in execution order.
- Before VECTOR_SEARCH, emit one ENTITY_LOOKUP for every movie in entities. Multi-movie questions must resolve every referenced movie before the single scoped VECTOR_SEARCH.
- Use structured operations whenever metadata can answer the request.
- Never use VECTOR_SEARCH for catalog enumeration, counting, filtering, sorting, or grouping.
- Semantic discovery may combine METADATA_FILTER followed by VECTOR_SEARCH; the vector search is restricted to catalog candidate movie IDs.
- Requests for every movie, all movies, a complete catalog/list, every title, or all available titles require CATALOG_SCAN and must not use VECTOR_SEARCH.
- "Explain the ending of Interstellar" uses ENTITY_LOOKUP for Interstellar followed by VECTOR_SEARCH.
- "How many Nolan movies are there?" uses METADATA_FILTER with director Christopher Nolan followed by COUNT.
- "Show Nolan movies after 2010 sorted by IMDb rating" uses METADATA_FILTER with director and year.gte, followed by SORT rating desc.
- For that example, operations MUST be exactly shaped like [{"type":"METADATA_FILTER","director":"Christopher Nolan","year":{"gte":2010}},{"type":"SORT","field":"rating","direction":"desc"}].
- METADATA_FILTER places filter names directly on the operation. Never emit generic "field", "operator", or "value" keys, and never use dotted keys such as "year.gte".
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
