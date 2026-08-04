import { z } from 'zod';
import { answerPreferencesSchema, type AnswerPreferences } from '@/interfaces/answers';
import type { ExecutionResult } from '@/interfaces/execution';
import {
  CONVERSATION_TOPICS,
  EVIDENCE_SECTIONS,
  type ConversationState,
  type ConversationTopic,
  type EvidenceSection,
} from '@/interfaces/conversations';
import {
  Intent,
  QUERY_TASKS,
  linkedEntitySchema,
  queryEntityTypeSchema,
  queryPlanSchema,
  type QueryAnalysisResult,
  type QueryPlan,
} from '@/interfaces/query-understanding';

const stateSchema = z.object({
  activeEntities: z.array(z.string()).default([]),
  activeMovie: z.string().nullable().default(null),
  activeMovies: z.array(z.string()).default([]),
  activeLinkedEntities: z.array(linkedEntitySchema).default([]),
  answerPreferences: answerPreferencesSchema.default({
    answerLength: 'MEDIUM',
    spoilerPreference: 'ASKED_ONLY',
    recommendationStyle: 'BALANCED',
    preferredGenres: [],
    explanationDepth: 'STANDARD',
  }),
  activeFranchise: z.string().nullable().default(null),
  activeFranchises: z.array(z.string()).default([]),
  activePeople: z.array(z.string()).default([]),
  activeGenre: z.string().nullable().default(null),
  activeTopic: z.enum(CONVERSATION_TOPICS).default('GENERAL'),
  lastEvidenceSections: z.array(z.enum(EVIDENCE_SECTIONS)).default([]),
  lastRecommendation: z.preprocess(
    (value) =>
      value === null || value === undefined
        ? []
        : typeof value === 'string'
          ? [value]
          : value,
    z.array(z.string()).default([]),
  ),
  lastAssistantMovies: z.array(z.string()).default([]),
  lastComparedMovies: z.array(z.string()).default([]),
  recentlyMentionedEntities: z
    .array(
      z.object({
        type: queryEntityTypeSchema,
        name: z.string(),
      }),
    )
    .default([]),
  comparisonEntities: z.array(z.string()).default([]),
  recommendationSeedMovie: z.string().nullable().default(null),
  previousQueryIntent: z.nativeEnum(Intent).nullable().default(null),
  previousTask: z.enum(QUERY_TASKS).nullable().default(null),
  previousConstraints: z
    .record(z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]))
    .default({}),
  lastQueryPlan: queryPlanSchema.nullable().default(null),
  semanticHistory: z.array(queryPlanSchema).max(12).default([]),
  turnIndex: z.number().int().nonnegative().default(0),
  lastRecommendationTurn: z.number().int().nonnegative().nullable().default(null),
  lastComparisonTurn: z.number().int().nonnegative().nullable().default(null),
  pendingClarification: z
    .object({
      entity: z.string(),
      candidates: z.array(
        z.object({
          movieId: z.string(),
          title: z.string(),
          confidence: z.number(),
          strategy: z.string(),
        }),
      ),
    })
    .nullable()
    .default(null),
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

const topicFromQuery = (query: string): ConversationTopic | null => {
  const patterns: ReadonlyArray<readonly [RegExp, ConversationTopic]> = [
    [/\bending\b/iu, 'ENDING'],
    [/\b(?:plot|story|synopsis|summary|overview)\b/iu, 'PLOT'],
    [/\b(?:themes?|meaning)\b/iu, 'THEMES'],
    [/\bcharacters?\b/iu, 'CHARACTERS'],
    [/\b(?:cast|actors?|starring)\b/iu, 'CAST'],
    [/\b(?:music|soundtrack|composer)\b/iu, 'MUSIC'],
    [/\b(?:reviews?|reception|ratings?)\b/iu, 'RECEPTION'],
    [/\bawards?\b/iu, 'AWARDS'],
    [/\blegacy\b/iu, 'LEGACY'],
    [/\b(?:director|directed)\b/iu, 'DIRECTOR'],
    [/\b(?:production|development|filming|marketing)\b/iu, 'PRODUCTION'],
  ];

  return patterns.find(([pattern]) => pattern.test(query))?.[1] ?? null;
};

const topicFor = (plan: QueryPlan, previous: ConversationTopic): ConversationTopic => {
  const plannedTopic = topicsByPlannerSection[plan.section?.trim().toLowerCase() ?? ''];
  if (plannedTopic) return plannedTopic;
  const inferredTopic = topicFromQuery(plan.rewrittenQuery);
  if (inferredTopic && [Intent.SECTION_QUERY, Intent.MOVIE_FACT].includes(plan.intent))
    return inferredTopic;
  if (
    [Intent.RECOMMENDATION, Intent.LIST_RECOMMENDATION, Intent.SIMILAR_MOVIES].includes(
      plan.intent,
    )
  )
    return 'GENERAL';
  if (plan.intent === Intent.MOVIE_FACT) return 'GENERAL';
  if (plan.intent === Intent.GENERAL_CHAT) return 'GENERAL';

  return previous;
};

const movieRows = (result?: ExecutionResult): Array<Record<string, unknown>> =>
  result && Array.isArray(result.structuredData.movies)
    ? (result.structuredData.movies as Array<Record<string, unknown>>)
    : [];

const orderedUnique = (values: string[]): string[] => [
  ...new Set(values.filter(Boolean)),
];

const metadataRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {};

const stateConstraints = (
  constraints: QueryAnalysisResult['constraints'],
): ConversationState['previousConstraints'] =>
  Object.fromEntries(
    Object.entries(constraints).map(([key, value]) => [
      key,
      Array.isArray(value) ? [...(value as readonly string[])] : value,
    ]),
  ) as ConversationState['previousConstraints'];

const canonicalMovieTitles = (result?: ExecutionResult): string[] =>
  orderedUnique([
    ...movieRows(result).map(({ title }) => (typeof title === 'string' ? title : '')),
    ...(result?.documents ?? []).map((document) => {
      const metadata = metadataRecord(document.metadata);
      if (typeof metadata.movieTitle === 'string') return metadata.movieTitle;

      return metadata.movieId ? document.title.replace(/\s+\(film\)$/iu, '').trim() : '';
    }),
  ]);

const mentionPosition = (answer: string, title: string): number => {
  // Very short titles such as "It" and "Up" are too ambiguous for an
  // unstructured, case-insensitive fallback.
  if (title.trim().length <= 3) return answer.indexOf(title);
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

  const match = new RegExp(
    `(?:^|[^\\p{L}\\p{N}])${escaped}(?:$|[^\\p{L}\\p{N}])`,
    'iu',
  ).exec(answer);

  return match?.index ?? -1;
};

const splitPeople = (value: unknown): string[] =>
  typeof value === 'string'
    ? value
        .split(/,|;|\n|\band\b/iu)
        .map((name) => name.trim())
        .filter(Boolean)
    : [];

const groundedAssistantPeople = (
  answer: string,
  result?: ExecutionResult,
): Array<{ type: 'ACTOR' | 'DIRECTOR'; name: string }> => {
  const people: Array<{ type: 'ACTOR' | 'DIRECTOR'; name: string }> = [];
  for (const document of result?.documents ?? []) {
    const infobox = metadataRecord(metadataRecord(document.metadata).infobox);
    for (const name of orderedUnique([
      ...splitPeople(infobox.director),
      ...splitPeople(infobox.directed_by),
    ]))
      if (mentionPosition(answer, name) >= 0) people.push({ type: 'DIRECTOR', name });
    for (const name of orderedUnique(splitPeople(infobox.starring)))
      if (mentionPosition(answer, name) >= 0) people.push({ type: 'ACTOR', name });
  }

  return [
    ...new Map(
      people.map((person) => [`${person.type}:${person.name}`, person]),
    ).values(),
  ];
};

const actualEvidenceSections = (
  result: ExecutionResult | undefined,
): EvidenceSection[] => {
  const sections =
    result?.context?.evidence.map(({ section }) => section) ??
    result?.evidence?.items.map(({ section }) => section) ??
    [];

  return orderedUnique(
    sections
      .map((section) => section?.toUpperCase() ?? '')
      .filter((section): section is EvidenceSection =>
        EVIDENCE_SECTIONS.includes(section as EvidenceSection),
      ),
  ) as EvidenceSection[];
};

export class ConversationStateService {
  static empty(): ConversationState {
    return {
      activeEntities: [],
      activeMovie: null,
      activeMovies: [],
      activeLinkedEntities: [],
      answerPreferences: {
        answerLength: 'MEDIUM',
        spoilerPreference: 'ASKED_ONLY',
        recommendationStyle: 'BALANCED',
        preferredGenres: [],
        explanationDepth: 'STANDARD',
      },
      activeFranchise: null,
      activeFranchises: [],
      activePeople: [],
      activeGenre: null,
      activeTopic: 'GENERAL',
      lastEvidenceSections: [],
      lastRecommendation: [],
      lastAssistantMovies: [],
      lastComparedMovies: [],
      recentlyMentionedEntities: [],
      comparisonEntities: [],
      recommendationSeedMovie: null,
      previousQueryIntent: null,
      previousTask: null,
      previousConstraints: {},
      lastQueryPlan: null,
      semanticHistory: [],
      turnIndex: 0,
      lastRecommendationTurn: null,
      lastComparisonTurn: null,
      pendingClarification: null,
    };
  }

  static hydrate(value: unknown): ConversationState {
    const parsed = stateSchema.safeParse(value);
    if (parsed.success) return parsed.data;
    if (!value || typeof value !== 'object' || Array.isArray(value))
      return ConversationStateService.empty();

    const source = value as Record<string, unknown>;
    const validFields = Object.fromEntries(
      Object.entries(stateSchema.shape).flatMap(([key, schema]) => {
        if (!(key in source)) return [];
        const field = schema.safeParse(source[key]);

        return field.success ? [[key, field.data]] : [];
      }),
    );

    return stateSchema.parse(validFields);
  }

  static applyAnswerPreferences(
    state: ConversationState,
    query: string,
  ): ConversationState {
    const preferences: AnswerPreferences = { ...state.answerPreferences };
    if (
      /\b(?:longer|long|more detailed|in depth|in-depth)\s+(?:answers?|responses?)\b/i.test(
        query,
      ) ||
      /\b(?:answer|respond|explain)\b.*\b(?:longer|in detail|in depth)\b/i.test(query)
    )
      preferences.answerLength = 'LONG';
    if (
      /\b(?:shorter|short|brief|concise)\s+(?:answers?|responses?)\b/i.test(query) ||
      /\b(?:answer|respond|explain)\b.*\b(?:briefly|concisely)\b/i.test(query)
    )
      preferences.answerLength = 'SHORT';
    if (/\b(?:medium|normal)\s+(?:length\s+)?(?:answers?|responses?)\b/i.test(query))
      preferences.answerLength = 'MEDIUM';
    if (/\b(?:no|avoid|without)\s+spoilers?\b/i.test(query))
      preferences.spoilerPreference = 'AVOID';
    if (/\bspoilers?\s+(?:are|is)\s+(?:fine|okay|ok|allowed)\b/i.test(query))
      preferences.spoilerPreference = 'ALLOW';
    if (/\b(?:deep|detailed|thorough)\s+explanations?\b/i.test(query))
      preferences.explanationDepth = 'DETAILED';
    if (/\b(?:simple|basic)\s+explanations?\b/i.test(query))
      preferences.explanationDepth = 'SIMPLE';
    if (/\bdiverse\s+recommendations?\b/i.test(query))
      preferences.recommendationStyle = 'DIVERSE';
    if (/\bconcise\s+recommendations?\b/i.test(query))
      preferences.recommendationStyle = 'CONCISE';
    if (/\bdetailed\s+recommendations?\b/i.test(query))
      preferences.recommendationStyle = 'DETAILED';
    const genre = query.match(
      /\b(?:prefer|like|favour|favor)\s+(?:the\s+)?(sci-fi|science fiction|comedy|horror|thriller|romance|drama|action|fantasy)\b/i,
    )?.[1];
    if (genre)
      preferences.preferredGenres = [
        ...new Set([
          ...preferences.preferredGenres,
          genre.toLocaleLowerCase() === 'sci-fi'
            ? 'Science Fiction'
            : genre.replace(/\b\w/g, (letter) => letter.toLocaleUpperCase()),
        ]),
      ];

    return { ...state, answerPreferences: preferences };
  }

  private static updateAfterPlan(
    state: ConversationState,
    plan: QueryPlan,
    result?: ExecutionResult,
  ): ConversationState {
    const topic = topicFor(plan, state.activeTopic);
    const rows = movieRows(result);
    const planEntities =
      plan.intent === Intent.GENERAL_CHAT || plan.intent === Intent.CLARIFICATION
        ? []
        : plan.entities;
    const linkedMovies = (plan.linkedEntities ?? [])
      .filter(({ type }) => type === 'MOVIE')
      .map(({ title }) => title);
    const entityMovie = rows.find(({ title }) =>
      planEntities.some((entity) => String(title).toLowerCase() === entity.toLowerCase()),
    );
    const onlyMovie = rows.length === 1 ? rows[0] : undefined;
    const isComparison = plan.intent === Intent.COMPARISON;
    const hasPeopleFilter = Boolean(plan.filters.director || plan.filters.actor);
    const hasFranchiseFilter = Boolean(plan.filters.collection);
    const hasExplicitSubject =
      planEntities.length > 0 || hasPeopleFilter || hasFranchiseFilter;
    const activeMovie = isComparison
      ? null
      : (hasPeopleFilter || hasFranchiseFilter) && !linkedMovies.length
        ? null
        : String(
            entityMovie?.title ??
              onlyMovie?.title ??
              (linkedMovies.length === 1 ? linkedMovies[0] : undefined) ??
              (plan.linkedEntities === undefined && planEntities.length === 1
                ? planEntities[0]
                : undefined) ??
              state.activeMovie ??
              '',
          ) || null;
    const comparedMovies = isComparison
      ? orderedUnique([
          ...rows.map(({ title }) => (typeof title === 'string' ? title : '')),
          ...planEntities,
        ])
      : state.lastComparedMovies;
    const directors = orderedUnique([
      ...[plan.filters.director]
        .flat()
        .filter((value): value is string => typeof value === 'string'),
      ...(plan.linkedEntities ?? [])
        .filter(({ type }) => type === 'DIRECTOR')
        .map(({ title }) => title),
    ]);
    const actors = orderedUnique([
      ...[plan.filters.actor]
        .flat()
        .filter((value): value is string => typeof value === 'string'),
      ...(plan.linkedEntities ?? [])
        .filter(({ type }) => type === 'ACTOR' || type === 'PERSON')
        .map(({ title }) => title),
    ]);
    const genre = [plan.filters.genre]
      .flat()
      .find((value): value is string => typeof value === 'string');
    const franchise = [plan.filters.collection]
      .flat()
      .find((value): value is string => typeof value === 'string');
    const linkedFranchise = plan.linkedEntities?.find(
      ({ type }) => type === 'FRANCHISE',
    )?.title;
    const activeFranchise =
      franchise ?? linkedFranchise ?? (hasExplicitSubject ? null : state.activeFranchise);
    const activeMovies = isComparison
      ? comparedMovies
      : activeMovie
        ? hasExplicitSubject
          ? [activeMovie]
          : orderedUnique([activeMovie, ...state.activeMovies]).slice(0, 12)
        : hasExplicitSubject
          ? []
          : state.activeMovies;
    const currentPeople = orderedUnique([...directors, ...actors]);
    const currentPeopleEntities = [
      ...directors.map((name) => ({ type: 'DIRECTOR' as const, name })),
      ...actors.map((name) => ({ type: 'ACTOR' as const, name })),
    ];

    return {
      activeEntities: hasExplicitSubject
        ? orderedUnique([...planEntities, ...(activeMovie ? [activeMovie] : [])])
        : state.activeEntities,
      activeMovie,
      activeMovies,
      activeLinkedEntities: plan.linkedEntities?.length
        ? plan.linkedEntities
        : hasExplicitSubject
          ? []
          : state.activeLinkedEntities,
      answerPreferences: state.answerPreferences,
      activeFranchise,
      activeFranchises: activeFranchise
        ? [activeFranchise]
        : hasExplicitSubject
          ? []
          : state.activeFranchises,
      activePeople: currentPeople.length
        ? currentPeople
        : hasExplicitSubject
          ? []
          : state.activePeople,
      activeGenre: genre ?? (hasExplicitSubject ? null : state.activeGenre),
      activeTopic: topic,
      lastEvidenceSections: evidenceForTopic[topic],
      lastRecommendation: state.lastRecommendation,
      lastAssistantMovies: state.lastAssistantMovies,
      lastComparedMovies: comparedMovies,
      recentlyMentionedEntities: currentPeopleEntities.length
        ? currentPeopleEntities
        : state.recentlyMentionedEntities,
      comparisonEntities: isComparison ? comparedMovies : state.comparisonEntities,
      recommendationSeedMovie: state.recommendationSeedMovie,
      previousQueryIntent: state.previousQueryIntent,
      previousTask: state.previousTask,
      previousConstraints: state.previousConstraints,
      lastQueryPlan: plan,
      semanticHistory: state.semanticHistory,
      turnIndex: state.turnIndex,
      lastRecommendationTurn: state.lastRecommendationTurn,
      lastComparisonTurn: state.lastComparisonTurn,
      pendingClarification: state.pendingClarification,
    };
  }

  static updateAfterExecution(
    state: ConversationState,
    plan: QueryPlan,
    result?: ExecutionResult,
    analysis?: QueryAnalysisResult,
  ): ConversationState {
    const planned = ConversationStateService.updateAfterPlan(state, plan, result);
    const actualSections = actualEvidenceSections(result);
    const turnIndex = state.turnIndex + 1;
    const analyzedMovies =
      analysis?.entities
        .filter(({ type }) => type === 'MOVIE')
        .map(({ normalizedValue }) => normalizedValue) ?? [];
    const analyzedPeople =
      analysis?.entities
        .filter(({ type }) =>
          ['PERSON', 'ACTOR', 'DIRECTOR', 'WRITER', 'COMPOSER', 'PRODUCER'].includes(
            type,
          ),
        )
        .map(({ normalizedValue }) => normalizedValue) ?? [];
    const analyzedFranchises =
      analysis?.entities
        .filter(({ type }) => type === 'FRANCHISE')
        .map(({ normalizedValue }) => normalizedValue) ?? [];
    const explicitTypedSubject = Boolean(
      analyzedMovies.length || analyzedPeople.length || analyzedFranchises.length,
    );
    const typedActiveMovie =
      plan.intent === Intent.COMPARISON
        ? null
        : analyzedMovies.length === 1
          ? analyzedMovies[0]!
          : analyzedPeople.length || analyzedFranchises.length
            ? null
            : planned.activeMovie;

    return {
      ...planned,
      activeMovie: typedActiveMovie,
      activeMovies: orderedUnique([
        ...analyzedMovies,
        ...(typedActiveMovie ? [typedActiveMovie] : []),
        ...(explicitTypedSubject ? [] : planned.activeMovies),
      ]).slice(0, 12),
      activePeople: (analyzedPeople.length
        ? orderedUnique(analyzedPeople)
        : explicitTypedSubject
          ? []
          : planned.activePeople
      ).slice(0, 12),
      activeFranchise:
        analyzedFranchises[0] ?? (explicitTypedSubject ? null : planned.activeFranchise),
      activeFranchises: (analyzedFranchises.length
        ? orderedUnique(analyzedFranchises)
        : explicitTypedSubject
          ? []
          : planned.activeFranchises
      ).slice(0, 12),
      activeEntities: orderedUnique([
        ...(analysis?.entities.map(({ normalizedValue }) => normalizedValue) ?? []),
        ...planned.activeEntities,
      ]).slice(0, 12),
      lastEvidenceSections: result
        ? actualSections
        : plan.executionPlan.operations.length
          ? planned.lastEvidenceSections
          : [],
      lastQueryPlan: plan,
      recentlyMentionedEntities: analysis?.entities.length
        ? analysis.entities
            .map(({ type, normalizedValue }) => ({
              type,
              name: normalizedValue,
            }))
            .slice(0, 12)
        : planned.recentlyMentionedEntities,
      comparisonEntities:
        plan.intent === Intent.COMPARISON
          ? orderedUnique(plan.entities)
          : planned.comparisonEntities,
      recommendationSeedMovie:
        typeof analysis?.constraints.recommendationSeedMovie === 'string'
          ? analysis.constraints.recommendationSeedMovie
          : plan.intent === Intent.SIMILAR_MOVIES
            ? (plan.entities[0] ?? planned.activeMovie)
            : null,
      previousQueryIntent: analysis?.intent ?? plan.intent,
      previousTask: analysis?.task ?? planned.previousTask,
      previousConstraints: analysis
        ? stateConstraints(analysis.constraints)
        : planned.previousConstraints,
      semanticHistory: [...state.semanticHistory, plan].slice(-12),
      turnIndex,
      lastComparisonTurn:
        plan.intent === Intent.COMPARISON ? turnIndex : state.lastComparisonTurn,
      pendingClarification: null,
    };
  }

  static updateAfterAssistantResponse(
    state: ConversationState,
    plan: QueryPlan,
    answer: string,
    result?: ExecutionResult,
  ): ConversationState {
    const assistantMovies = canonicalMovieTitles(result)
      .map((title) => ({ title, position: mentionPosition(answer, title) }))
      .filter(({ position }) => position >= 0)
      .sort((left, right) => left.position - right.position)
      .map(({ title }) => title);
    const assistantPeople = groundedAssistantPeople(answer, result);
    const isRecommendation = [
      Intent.RECOMMENDATION,
      Intent.LIST_RECOMMENDATION,
      Intent.SIMILAR_MOVIES,
    ].includes(plan.intent);
    const recommendedMovies = isRecommendation
      ? assistantMovies.filter(
          (title) =>
            !state.recommendationSeedMovie ||
            title.toLocaleLowerCase() !==
              state.recommendationSeedMovie.toLocaleLowerCase(),
        )
      : assistantMovies;
    const activeMovie =
      plan.intent === Intent.COMPARISON
        ? null
        : isRecommendation && recommendedMovies.length
          ? (recommendedMovies[0] ?? null)
          : state.activeMovie
            ? state.activeMovie
            : assistantMovies.length === 1
              ? (assistantMovies[0] ?? null)
              : null;

    const recommendationReferenced = plan.entities.some((entity) =>
      state.lastRecommendation.some(
        (movie) => movie.toLocaleLowerCase() === entity.toLocaleLowerCase(),
      ),
    );
    const comparisonReferenced = plan.entities.some((entity) =>
      state.lastComparedMovies.some(
        (movie) => movie.toLocaleLowerCase() === entity.toLocaleLowerCase(),
      ),
    );
    const canonicalEntities = orderedUnique([
      ...assistantMovies,
      ...(isRecommendation
        ? []
        : movieRows(result).map(({ title }) => (typeof title === 'string' ? title : ''))),
      ...(state.activeMovie ? [state.activeMovie] : []),
    ]).slice(0, 12);

    return {
      ...state,
      activeMovie,
      activeEntities: canonicalEntities,
      activeMovies: orderedUnique([
        ...(activeMovie ? [activeMovie] : []),
        ...assistantMovies,
        ...state.activeMovies,
      ]).slice(0, 12),
      activePeople: assistantPeople.length
        ? orderedUnique(assistantPeople.map(({ name }) => name)).slice(0, 12)
        : state.activePeople,
      recentlyMentionedEntities: assistantPeople.length
        ? [
            ...assistantPeople,
            ...state.recentlyMentionedEntities.filter(
              ({ type, name }) =>
                !assistantPeople.some(
                  (person) => person.type === type && person.name === name,
                ),
            ),
          ].slice(0, 12)
        : state.recentlyMentionedEntities,
      lastRecommendation: isRecommendation
        ? recommendedMovies
        : recommendationReferenced &&
            state.lastRecommendationTurn !== null &&
            state.turnIndex - state.lastRecommendationTurn <= 2
          ? state.lastRecommendation
          : [],
      lastAssistantMovies: assistantMovies,
      lastComparedMovies:
        plan.intent === Intent.COMPARISON
          ? orderedUnique([...state.lastComparedMovies, ...canonicalMovieTitles(result)])
          : comparisonReferenced &&
              state.lastComparisonTurn !== null &&
              state.turnIndex - state.lastComparisonTurn <= 2
            ? state.lastComparedMovies
            : [],
      comparisonEntities:
        plan.intent === Intent.COMPARISON
          ? orderedUnique([
              ...state.comparisonEntities,
              ...plan.entities,
              ...canonicalMovieTitles(result),
            ])
          : comparisonReferenced &&
              state.lastComparisonTurn !== null &&
              state.turnIndex - state.lastComparisonTurn <= 2
            ? state.comparisonEntities
            : [],
      lastQueryPlan: plan,
      lastRecommendationTurn: isRecommendation
        ? state.turnIndex
        : recommendationReferenced
          ? state.lastRecommendationTurn
          : null,
      lastComparisonTurn:
        plan.intent === Intent.COMPARISON
          ? state.turnIndex
          : comparisonReferenced
            ? state.lastComparisonTurn
            : null,
      pendingClarification: null,
    };
  }
}
