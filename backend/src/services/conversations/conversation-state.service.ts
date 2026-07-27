import { z } from 'zod';
import type { ExecutionResult } from '@/interfaces/execution';
import {
  CONVERSATION_TOPICS,
  EVIDENCE_SECTIONS,
  type ConversationState,
  type ConversationTopic,
  type EvidenceSection,
} from '@/interfaces/conversations';
import { Intent, queryPlanSchema, type QueryPlan } from '@/interfaces/query-understanding';
import type { StructuredGeneration } from '@/interfaces/pipeline';

const stateSchema = z.object({
  activeEntities: z.array(z.string()).default([]),
  activeMovie: z.string().nullable().default(null),
  activeTopic: z.enum(CONVERSATION_TOPICS).default('GENERAL'),
  lastEvidenceSections: z.array(z.enum(EVIDENCE_SECTIONS)).default([]),
  lastRecommendation: z.preprocess(
    (value) => value === null || value === undefined ? []
      : typeof value === 'string' ? [value] : value,
    z.array(z.string()).default([]),
  ),
  lastAssistantMovies: z.array(z.string()).default([]),
  lastComparedMovies: z.array(z.string()).default([]),
  lastQueryPlan: queryPlanSchema.nullable().default(null),
  turnIndex: z.number().int().nonnegative().default(0),
  lastRecommendationTurn: z.number().int().nonnegative().nullable().default(null),
  lastComparisonTurn: z.number().int().nonnegative().nullable().default(null),
  pendingClarification: z.object({
    entity: z.string(),
    candidates: z.array(z.object({
      movieId: z.string(),
      title: z.string(),
      confidence: z.number(),
      strategy: z.string(),
    })),
  }).nullable().default(null),
});

const evidenceForTopic: Record<ConversationTopic, EvidenceSection[]> = {
  ENDING: ['PLOT', 'THEMES'],
  PLOT: ['PLOT'],
  THEMES: ['THEMES', 'PLOT'],
  CAST: ['CAST'],
  CHARACTERS: ['CAST', 'PLOT'],
  MUSIC: ['MUSIC'],
  RECEPTION: ['RECEPTION'],
  AWARDS: ['AWARDS'],
  LEGACY: ['LEGACY'],
  DIRECTOR: ['SUMMARY'],
  MOVIE_QUALITY: ['RECEPTION', 'LEGACY'],
  PRODUCTION: ['PRODUCTION'],
  GENERAL: ['SUMMARY'],
};

const topicsByPlannerSection: Record<string, ConversationTopic> = {
  ending: 'ENDING',
  plot: 'PLOT',
  story: 'PLOT',
  synopsis: 'PLOT',
  summary: 'PLOT',
  overview: 'PLOT',
  theme: 'THEMES',
  themes: 'THEMES',
  meaning: 'THEMES',
  characters: 'CHARACTERS',
  character: 'CHARACTERS',
  cast: 'CAST',
  actors: 'CAST',
  music: 'MUSIC',
  soundtrack: 'MUSIC',
  score: 'MUSIC',
  composer: 'MUSIC',
  reception: 'RECEPTION',
  reviews: 'RECEPTION',
  quality: 'MOVIE_QUALITY',
  director: 'DIRECTOR',
  awards: 'AWARDS',
  legacy: 'LEGACY',
  production: 'PRODUCTION',
};

const topicFor = (plan: QueryPlan, previous: ConversationTopic): ConversationTopic => {
  const plannedTopic = topicsByPlannerSection[plan.section?.trim().toLowerCase() ?? ''];
  if (plannedTopic) return plannedTopic;
  if (plan.intent === Intent.RECOMMENDATION) return 'GENERAL';
  if (plan.intent === Intent.MOVIE_FACT) return 'GENERAL';

  return previous;
};

const movieRows = (result?: ExecutionResult): Array<Record<string, unknown>> =>
  result && Array.isArray(result.structuredData.movies)
    ? result.structuredData.movies as Array<Record<string, unknown>>
    : [];

const orderedUnique = (values: string[]): string[] => [...new Set(values.filter(Boolean))];

const canonicalMovieTitles = (result?: ExecutionResult): string[] => orderedUnique([
  ...movieRows(result).map(({ title }) => typeof title === 'string' ? title : ''),
  ...(result?.documents ?? []).map(({ title }) => title.replace(/\s+\(film\)$/i, '').trim()),
]);

const actualEvidenceSections = (result: ExecutionResult | undefined): EvidenceSection[] => {
  const sections = result?.context?.evidence.map(({ section }) => section)
    ?? result?.evidence?.items.map(({ section }) => section)
    ?? [];

  return orderedUnique(sections
    .map((section) => section?.toUpperCase() ?? '')
    .filter((section): section is EvidenceSection =>
      EVIDENCE_SECTIONS.includes(section as EvidenceSection))) as EvidenceSection[];
};

export class ConversationStateService {


  static empty(): ConversationState {
    return {
      activeEntities: [],
      activeMovie: null,
      activeTopic: 'GENERAL',
      lastEvidenceSections: [],
      lastRecommendation: [],
      lastAssistantMovies: [],
      lastComparedMovies: [],
      lastQueryPlan: null,
      turnIndex: 0,
      lastRecommendationTurn: null,
      lastComparisonTurn: null,
      pendingClarification: null,
    };
  }

  static hydrate(value: unknown): ConversationState {
    const parsed = stateSchema.safeParse(value);

    return parsed.success ? parsed.data : ConversationStateService.empty();
  }

  static summarize(state: ConversationState): string {

    return JSON.stringify({
      activeEntities: state.activeEntities,
      activeMovie: state.activeMovie,
      activeTopic: state.activeTopic,
      lastEvidenceSections: state.lastEvidenceSections,
      lastRecommendation: state.lastRecommendation,
      lastAssistantMovies: state.lastAssistantMovies,
      lastComparedMovies: state.lastComparedMovies,
      turnIndex: state.turnIndex,
      pendingClarification: state.pendingClarification,
      lastQueryPlan: state.lastQueryPlan ? {
        intent: state.lastQueryPlan.intent,
        entities: state.lastQueryPlan.entities,
        section: state.lastQueryPlan.section,
        rewrittenQuery: state.lastQueryPlan.rewrittenQuery,
        executionPlan: state.lastQueryPlan.executionPlan,
      } : null,
    });
  }

  static updateAfterPlan(state: ConversationState, plan: QueryPlan, result?: ExecutionResult): ConversationState {

    const topic = topicFor(plan, state.activeTopic);
    const rows = movieRows(result);
    const planEntities = plan.intent === Intent.GENERAL_CHAT || plan.intent === Intent.CLARIFICATION
      ? []
      : plan.entities;
    const entityMovie = rows.find(({ title }) => planEntities.some((entity) => String(title).toLowerCase() === entity.toLowerCase()));
    const onlyMovie = rows.length === 1 ? rows[0] : undefined;
    const isComparison = plan.intent === Intent.COMPARISON;
    const activeMovie = isComparison
      ? null
      : String(
        entityMovie?.title
          ?? onlyMovie?.title
          ?? (planEntities.length === 1 ? planEntities[0] : undefined)
          ?? state.activeMovie
          ?? '',
      ) || null;
    const comparedMovies = isComparison
      ? orderedUnique([
        ...rows.map(({ title }) => typeof title === 'string' ? title : ''),
        ...planEntities,
      ])
      : state.lastComparedMovies;

    return {
      activeEntities: orderedUnique([...planEntities, ...(activeMovie ? [activeMovie] : []), ...state.activeEntities]),
      activeMovie,
      activeTopic: topic,
      lastEvidenceSections: evidenceForTopic[topic],
      lastRecommendation: state.lastRecommendation,
      lastAssistantMovies: state.lastAssistantMovies,
      lastComparedMovies: comparedMovies,
      lastQueryPlan: plan,
      turnIndex: state.turnIndex,
      lastRecommendationTurn: state.lastRecommendationTurn,
      lastComparisonTurn: state.lastComparisonTurn,
      pendingClarification: state.pendingClarification,
    };
  }

  static updateAfterResponse(
    state: ConversationState,
    plan: QueryPlan,
    answer: string,
    result?: ExecutionResult,
    generation?: StructuredGeneration,
  ): ConversationState {
    return ConversationStateService.updateAfterAssistantResponse(
      ConversationStateService.updateAfterExecution(state, plan, result),
      plan,
      answer,
      result,
      generation,
    );
  }

  static updateAfterExecution(
    state: ConversationState,
    plan: QueryPlan,
    result?: ExecutionResult,
  ): ConversationState {
    const planned = ConversationStateService.updateAfterPlan(state, plan, result);
    const actualSections = actualEvidenceSections(result);
    const turnIndex = state.turnIndex + 1;

    return {
      ...planned,
      lastEvidenceSections: result
        ? actualSections
        : plan.executionPlan.operations.length ? planned.lastEvidenceSections : [],
      lastQueryPlan: plan,
      turnIndex,
      lastComparisonTurn: plan.intent === Intent.COMPARISON
        ? turnIndex
        : state.lastComparisonTurn,
      pendingClarification: null,
    };
  }

  static updateAfterAssistantResponse(
    state: ConversationState,
    plan: QueryPlan,
    answer: string,
    result?: ExecutionResult,
    generation?: StructuredGeneration,
  ): ConversationState {
    const rows = movieRows(result);
    const titleById = new Map<string, string>();

    for (const row of rows) {
      const title = typeof row.title === 'string' ? row.title : '';
      const id = String(row.id ?? row.movieId ?? '');
      if (id && title) titleById.set(id, title);
    }

    for (const document of result?.documents ?? []) {
      const movieId = String((document.metadata as Record<string, unknown>).movieId ?? '');
      if (movieId && !titleById.has(movieId))
        titleById.set(movieId, document.title.replace(/\s+\(film\)$/i, '').trim());
    }
    const structuredIds = generation
      ? orderedUnique([...generation.mentionedMovieIds, ...generation.recommendedMovieIds])
      : [];
    const assistantMovies = generation
      ? structuredIds.map((id) => titleById.get(id)).filter((title): title is string => Boolean(title))
      : [];
    const recommendedMovies = generation
      ? generation.recommendedMovieIds
        .map((id) => titleById.get(id))
        .filter((title): title is string => Boolean(title))
      : assistantMovies;
    const isRecommendation = plan.intent === Intent.RECOMMENDATION;
    const activeMovie = plan.intent === Intent.COMPARISON
      ? null
      : isRecommendation && assistantMovies.length
        ? assistantMovies[0] ?? null
        : state.activeMovie
          ? state.activeMovie
        : assistantMovies.length === 1 ? assistantMovies[0] ?? null
          : null;

    const recommendationReferenced = plan.entities.some((entity) =>
      state.lastRecommendation.some((movie) =>
        movie.toLocaleLowerCase() === entity.toLocaleLowerCase()));
    const comparisonReferenced = plan.entities.some((entity) =>
      state.lastComparedMovies.some((movie) =>
        movie.toLocaleLowerCase() === entity.toLocaleLowerCase()));
    const canonicalEntities = orderedUnique([
      ...assistantMovies,
      ...(isRecommendation ? [] : movieRows(result)
        .map(({ title }) => typeof title === 'string' ? title : '')),
      ...(state.activeMovie ? [state.activeMovie] : []),
    ]).slice(0, 12);

    return {
      ...state,
      activeMovie,
      activeEntities: canonicalEntities,
      lastRecommendation: isRecommendation
        ? recommendedMovies
        : recommendationReferenced
          && state.lastRecommendationTurn !== null
          && state.turnIndex - state.lastRecommendationTurn <= 2
          ? state.lastRecommendation : [],
      lastAssistantMovies: assistantMovies,
      lastComparedMovies: plan.intent === Intent.COMPARISON
        ? orderedUnique([...state.lastComparedMovies, ...canonicalMovieTitles(result)])
        : comparisonReferenced
          && state.lastComparisonTurn !== null
          && state.turnIndex - state.lastComparisonTurn <= 2
          ? state.lastComparedMovies : [],
      lastQueryPlan: plan,
      lastRecommendationTurn: isRecommendation
        ? state.turnIndex
        : recommendationReferenced ? state.lastRecommendationTurn : null,
      lastComparisonTurn: plan.intent === Intent.COMPARISON
        ? state.turnIndex
        : comparisonReferenced ? state.lastComparisonTurn : null,
      pendingClarification: null,
    };
  }

  static updateAfterFailure(state: ConversationState, plan: QueryPlan): ConversationState {
    return {
      ...state,
      activeTopic: topicFor(plan, state.activeTopic),
      lastEvidenceSections: [],
      lastAssistantMovies: [],
      lastQueryPlan: plan,
      turnIndex: state.turnIndex + 1,
      pendingClarification: null,
    };
  }

  static updateAfterEntityFailure(
    state: ConversationState,
    plan: QueryPlan,
    result: ExecutionResult,
  ): ConversationState {
    const resolutions = Array.isArray(result.structuredData.entityResolutions)
      ? result.structuredData.entityResolutions as Array<Record<string, unknown>>
      : [];
    const ambiguous = resolutions.find(({ needsClarification }) =>
      needsClarification === true);
    const candidates = Array.isArray(ambiguous?.candidates)
      ? ambiguous.candidates as Array<Record<string, unknown>> : [];

    return {
      ...ConversationStateService.updateAfterFailure(state, plan),
      pendingClarification: ambiguous ? {
        entity: String(ambiguous.requestedEntity ?? ''),
        candidates: candidates.map((candidate) => ({
          movieId: String(candidate.movieId ?? ''),
          title: String(candidate.title ?? ''),
          confidence: Number(candidate.confidence ?? 0),
          strategy: String(candidate.strategy ?? ''),
        })),
      } : null,
    };
  }

  static evidenceFor(topic: ConversationTopic): EvidenceSection[] {
    return [...evidenceForTopic[topic]];
  }
}
