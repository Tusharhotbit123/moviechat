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

const mentionedMovies = (answer: string, candidates: string[]): string[] =>
  candidates
    .map((title) => ({
      title,
      index: answer.search(new RegExp(`\\b${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i')),
    }))
    .filter(({ index }) => index >= 0)
    .sort((left, right) => left.index - right.index)
    .map(({ title }) => title);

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
    const lookupEntity = plan.executionPlan.operations.find((operation) => operation.type === 'ENTITY_LOOKUP')?.entity;
    const isComparison = plan.intent === Intent.COMPARISON;
    const activeMovie = isComparison
      ? null
      : String(entityMovie?.title ?? onlyMovie?.title ?? lookupEntity ?? state.activeMovie ?? '') || null;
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
    };
  }

  static updateAfterAnswer(state: ConversationState, answer: string, result: ExecutionResult): ConversationState {
    const candidates = [
      ...movieRows(result),
      ...result.documents.map(({ title }) => ({ title: title.replace(/\s+\(film\)$/i, '').trim() })),
    ];
    const mentioned = candidates.find(({ title }) => typeof title === 'string' && new RegExp(`\\b${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(answer));
    if (!mentioned?.title) return state;
    const activeMovie = String(mentioned.title);

    return { ...state, activeMovie, activeEntities: orderedUnique([activeMovie, ...state.activeEntities]) };
  }

  static updateAfterResponse(
    state: ConversationState,
    plan: QueryPlan,
    answer: string,
    result?: ExecutionResult,
  ): ConversationState {
    const planned = ConversationStateService.updateAfterPlan(state, plan, result);
    const candidates = canonicalMovieTitles(result);
    const assistantMovies = mentionedMovies(answer, candidates);
    const isRecommendation = plan.intent === Intent.RECOMMENDATION;
    const actualSections = actualEvidenceSections(result);
    const activeMovie = plan.intent === Intent.COMPARISON
      ? null
      : assistantMovies.length === 1 ? assistantMovies[0] ?? null
        : assistantMovies.length > 1 ? null : planned.activeMovie;

    return {
      ...planned,
      activeMovie,
      activeEntities: orderedUnique([
        ...assistantMovies,
        ...planned.activeEntities,
        ...(plan.intent === Intent.COMPARISON ? candidates : []),
      ]),
      lastEvidenceSections: actualSections.length
        ? actualSections
        : plan.executionPlan.operations.length ? planned.lastEvidenceSections : [],
      lastRecommendation: isRecommendation
        ? assistantMovies
        : planned.lastRecommendation,
      lastAssistantMovies: assistantMovies.length
        ? assistantMovies
        : planned.lastAssistantMovies,
      lastComparedMovies: plan.intent === Intent.COMPARISON
        ? orderedUnique([...planned.lastComparedMovies, ...candidates])
        : planned.lastComparedMovies,
      lastQueryPlan: plan,
    };
  }

  static evidenceFor(topic: ConversationTopic): EvidenceSection[] {
    return [...evidenceForTopic[topic]];
  }
}
