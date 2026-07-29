import { env } from '@/config';
import { QueryPlannerError } from '@/exceptions';
import { logger } from '@/logger';
import { LLMFactory } from '@/services/llm';
import { HeuristicRouterService } from './heuristic-router.service.js';
import {
  INTENT_VALUES,
  Intent,
  queryPlanSchema,
  queryPlanShapeSchema,
  type QueryPlan,
  type MovieQueryIR,
  type MovieQueryTask,
  type ReasoningPlan,
} from '@/interfaces/query-understanding';
import { PlannerPromptRenderer } from './planner-prompt-renderer.service.js';
import type { ConversationState } from '@/interfaces/conversations';
import { QueryPlanValidator } from './query-plan-validator.service.js';
import type { ResolvedConversationReferences } from './conversation-reference-resolver.service.js';
import { PlannerEntitySanitizer } from './planner-entity-sanitizer.service.js';
import { z } from 'zod';
import type { SemanticFrame } from '@/interfaces/pipeline';
import { LogicalPlanBuilder, LogicalPlanValidator, QueryOptimizer } from '@/services/pipeline';
import type { NlpQueryAnalysis } from './nlp-query-analyzer.service.js';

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
  linkedEntities: queryPlanShapeSchema.shape.linkedEntities,
  anchorMovie: queryPlanShapeSchema.shape.anchorMovie,
}).strict();

export class QueryPlannerService {
  static planIr(ir: MovieQueryIR, reasoning?: ReasoningPlan): QueryPlan {
    const intentByTask: Record<MovieQueryTask, Intent> = {
      GENERAL_CHAT: Intent.GENERAL_CHAT,
      MOVIE_FACT: Intent.MOVIE_FACT,
      ENTITY_LOOKUP: Intent.ENTITY_INFO,
      PROPERTY_LOOKUP: ir.section ? Intent.SECTION_QUERY : Intent.ENTITY_INFO,
      SECTION_QUERY: Intent.SECTION_QUERY,
      RECOMMENDATION: Intent.RECOMMENDATION,
      LIST_RECOMMENDATION: Intent.LIST_RECOMMENDATION,
      SIMILAR_MOVIES: Intent.SIMILAR_MOVIES,
      DISCOVERY: Intent.DISCOVERY,
      COMPARISON: Intent.COMPARISON,
      RANKING: Intent.DISCOVERY,
      EXPLANATION: Intent.EXPLANATION,
      WHY_QUESTION: Intent.WHY_QUESTION,
      HOW_QUESTION: Intent.HOW_QUESTION,
      OPINION: Intent.OPINION,
      SUMMARY: Intent.SECTION_QUERY,
      CLARIFICATION: Intent.CLARIFICATION,
      ANALYSIS: Intent.EXPLANATION,
    };
    const intent = intentByTask[ir.task];
    const supportedFilterKeys = new Set([
      'title',
      'genre',
      'language',
      'year',
      'runtime',
      'director',
      'actor',
      'country',
      'certification',
      'award',
      'collection',
      'excludeSpoilers',
      'followUpAction',
      'relationship',
    ]);
    const filters = Object.fromEntries(
      Object.entries(ir.constraints).filter(([key]) =>
        supportedFilterKeys.has(key)),
    ) as QueryPlan['filters'];
    const movieEntities = [ir.primaryEntity, ...ir.secondaryEntities]
      .filter((candidate): candidate is NonNullable<typeof candidate> =>
        Boolean(candidate))
      .filter(({ type }) => type === 'MOVIE')
      .map(({ normalizedValue }) => normalizedValue);
    const requestedEvidence = ir.properties?.length
      ? ir.properties.map((property) =>
        property.toLocaleLowerCase().replaceAll('_', ' '))
      : ir.section
      ? [ir.section.toLocaleLowerCase().replaceAll('_', ' ')]
      : ir.property ? [ir.property.toLocaleLowerCase().replaceAll('_', ' ')] : [];
    const count = typeof ir.constraints.count === 'number'
      ? Math.min(ir.constraints.count, 50) : undefined;
    const frame: SemanticFrame = {
      intent,
      requestedEntities: movieEntities,
      requestedEvidence,
      constraints: {
        filters,
        ...(count !== undefined ? { limit: count } : {}),
      },
      comparisonTargets: intent === Intent.COMPARISON ? movieEntities : [],
      followUpReferences: [...ir.conversation.resolvedReferences],
      aggregation: ir.constraints.aggregate === 'COUNT'
        ? { type: 'COUNT' }
        : null,
      sorting: [
        Intent.RECOMMENDATION,
        Intent.LIST_RECOMMENDATION,
      ].includes(intent) || ir.task === 'RANKING'
        ? {
          field: typeof ir.constraints.sort === 'string'
            ? ir.constraints.sort.toLocaleLowerCase()
            : reasoning?.executionPlan.rankingStrategy
            ?.toLocaleLowerCase().includes('chronological')
            ? 'release_date' : reasoning?.executionPlan.rankingStrategy
              ?.toLocaleLowerCase().includes('rating')
              ? 'rating' : 'popularity',
          direction: typeof ir.constraints.sort === 'string'
            && ir.constraints.sort.toLocaleUpperCase() === 'RELEASE_DATE'
            ? 'asc' : 'desc',
        }
        : null,
      needsClarification: ir.task === 'CLARIFICATION',
      rewrittenQuery: ir.normalizedQuery,
      linkedEntities: ir.linkedEntities,
      anchorMovie: ir.anchorMovie,
    };
    const plan = QueryPlannerService.compileSemanticFrame(frame);
    logger.info({
      task: ir.task,
      confidence: ir.confidence,
      reasoningGoal: reasoning?.goal ?? null,
      reasoningType: reasoning?.reasoningType ?? null,
      selectedExecutors: reasoning?.executionPlan.executors ?? [],
      plannerOutput: plan,
      executionPlan: plan.executionPlan,
      retrievalStrategy: plan.retrievalStrategy,
    }, 'MovieQueryIR execution planning completed');

    return plan;
  }

  static async plan(
    query: string,
    conversation?: unknown,
    conversationState?: ConversationState | string,
    references?: ResolvedConversationReferences,
    nlpAnalysis?: NlpQueryAnalysis,
  ): Promise<QueryPlan> {
    const startedAt = performance.now();

    for (let malformedAttempt = 0; malformedAttempt <= 1; malformedAttempt += 1) {
      try {
        const response = await QueryPlannerService.requestWithTransientRetry(
          query,
          conversation,
          conversationState,
          references,
          nlpAnalysis,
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
            model: LLMFactory.getPlannerGateway().model,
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
            { model: LLMFactory.getPlannerGateway().model },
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
            model: LLMFactory.getPlannerGateway().model,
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
    nlpAnalysis?: NlpQueryAnalysis,
  ): Promise<PlannerResponse> {



    const renderedPrompt = PlannerPromptRenderer.render(
      QueryPlannerService.promptTemplate(),
      {
        query,
        conversation,
        conversationState,
        resolvedReferences: references,
        nlpAnalysis,
      },
    );

    for (let attempt = 0; attempt <= 1; attempt += 1) {
      try {
        return await LLMFactory.getPlannerGateway().jsonChat({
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
      linkedEntities: frame.linkedEntities,
      anchorMovie: frame.anchorMovie,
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
Allowed intents: ${INTENT_VALUES.join(', ')}.
Never choose retrieval strategies or execution operations. Those are produced deterministically downstream.
DeterministicNlpAnalysis is a fast preprocessing signal containing a candidate intent, confidence, entities, constraints, references, POS tags, dependency hints, and named entities. Verify it against the current query and conversation. Preserve a high-confidence prediction unless the query is ambiguous or the deterministic analysis demonstrably conflicts with explicit wording. When confidence is low, perform full semantic interpretation. Never copy analyzer metadata into the output or add fields to the schema.

Intent definitions, in priority order:
- GENERAL_CHAT: greetings or casual conversation.
- COMPARISON: compare two or more movies.
- RECOMMENDATION: suggest movies based on preferences.
- LIST_RECOMMENDATION: return a ranked or count-limited recommendation list.
- SIMILAR_MOVIES: recommend movies similar to a concrete seed movie.
- DISCOVERY: search for movies matching criteria, such as "sci-fi movies from 2020", "movies directed by Nolan", or "horror movies under 2 hours".
- SECTION_QUERY: ask about a specific aspect such as ending, plot, themes, characters, cast, director, music, soundtrack, awards, ratings, box office, reception, reviews, or legacy.
- MOVIE_FACT: request information about one or more specific movies that is not a comparison or section query.
- ENTITY_INFO: ask for information about a person, studio, franchise, or character.
- EXPLANATION: ask to explain or interpret a movie-related subject.
- WHY_QUESTION: ask why a movie-related event, choice, or interpretation holds.
- HOW_QUESTION: ask how a movie-related event, production detail, or interpretation works.
- OPINION: ask for an evaluation or viewpoint about a known movie.
- CLARIFICATION: use ONLY when the request cannot be understood. Do not use it merely because details or filters are absent.

requestedEntities must include every explicitly named movie that is the subject of the request. People, genres, years, languages, franchises, and other constraints belong in constraints.filters, not requestedEntities.
requestedEntities must never contain instruction words or imperative verbs. Words such as "Give", "Provide", "Walk", "Summarize", "Explain", and "Tell" are not entities merely because they are capitalized at the start of a sentence.
An entity must be an identifiable domain entity, never a free-form description. Domain entities include movie titles, franchises, actors, directors, studios, and characters. Because requestedEntities drives movie ENTITY_LOOKUP, put only concrete movie titles there. Represent directors with filters.director, actors with filters.actor, franchises with filters.collection, and other supported attributes with their existing filter or evidence fields.
User preferences and viewing context are not entities. This includes moods, genres, themes, qualities, timing, and descriptive phrases such as "happy ending", "funny", "sad", "emotional", "romantic", "horror", "family friendly", "sci-fi", "underrated", "recent", "short", "long", "feel-good", and "to watch right now". Preserve these preferences in rewrittenQuery, requestedEvidence, or supported constraints.filters; never copy the surrounding phrase into requestedEntities.
The phrase "similar to X" or "like X" is a preference relationship: extract X only when X is an identifiable movie title. Never extract "similar to", "like", or the rest of the descriptive phrase.
Recommendation requests include asking what to watch, asking for suggestions, or describing desired genres, moods, themes, qualities, runtime, or other preferences. Classify them as RECOMMENDATION even when no title is present. An empty requestedEntities array is valid and expected for unanchored recommendations.
Never invent an entity from leftover words after removing "suggest", "recommend", "movie", or similar request language. If no identifiable movie title exists, requestedEntities must be [].
Entity-free RECOMMENDATION plans use catalog and semantic recommendation retrieval and must not produce ENTITY_LOOKUP. The deterministic compiler creates execution operations; do not simulate them in the JSON.
Emit only the complete proper name, never a command token split from it. Preserve command-like words when they are part of a complete title, such as "Walk the Line".
Examples:
- "Give me the themes of The Matrix" has entities ["The Matrix"], never ["The Matrix","Give"].
- "Explain Interstellar" has entities ["Interstellar"], never ["Interstellar","Explain"].
- "Summarize Memento" has entities ["Memento"], never ["Memento","Summarize"].
- "Tell me about Her" has entities ["Her"], never ["Her","Tell"].
- "Who composed the score for Interstellar?" has entities ["Interstellar"].
Recommendation examples:
- "Suggest a comedy." => intent RECOMMENDATION, requestedEntities [], constraints.filters.genre "Comedy".
- "Recommend something with a happy ending." => intent RECOMMENDATION, requestedEntities []; "happy ending" is preference evidence, not a title.
- "I want a feel-good movie." => intent RECOMMENDATION, requestedEntities []; "feel-good" is a mood preference, not a title.
- "Recommend movies like Interstellar." => intent RECOMMENDATION, requestedEntities ["Interstellar"]; only "Interstellar" is a movie entity.
- "Best Nolan movies." => intent RECOMMENDATION, requestedEntities [], constraints.filters.director "Christopher Nolan"; "Nolan movies" is not a title.
- "Suggest a thriller under two hours." => intent RECOMMENDATION, requestedEntities [], constraints.filters.genre "Thriller" and a runtime upper bound; the descriptive phrase is not an entity.
- "Suggest me a good movie to watch right now, something with a happy ending." => intent RECOMMENDATION, requestedEntities []; neither "to watch right now" nor "something with a happy ending" is an entity.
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

Query understanding procedure:
{{queryUnderstandingInstructions}}

Conversation:
{{conversation}}

ConversationState:
{{conversationState}}

ResolvedReferences:
{{resolvedReferences}}

DeterministicNlpAnalysis:
{{nlpAnalysis}}

User Query:
{{query}}`;
  }
}
