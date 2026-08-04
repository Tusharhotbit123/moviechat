import type {
  ConversationEntitySource,
  ConversationReference,
  ConversationResolutionResult,
  ConversationState,
  ResolvedConversationEntity,
} from '@/interfaces/conversations';
import type { QueryEntityType } from '@/interfaces/query-understanding';
import type { CanonicalQuery } from '@/services/preprocessing';

type Candidate = Readonly<{
  type: QueryEntityType;
  name: string;
  source: ConversationEntitySource;
}>;

const unique = (values: readonly string[]): string[] => [
  ...new Set(values.map((value) => value.trim()).filter(Boolean)),
];

const candidates = (
  type: QueryEntityType,
  names: readonly string[],
  source: ConversationEntitySource,
): Candidate[] => unique(names).map((name) => ({ type, name, source }));

const movieCandidates = (state: ConversationState, plural: boolean): Candidate[] => {
  const recentMovies = state.recentlyMentionedEntities
    .filter(({ type }) => type === 'MOVIE')
    .map(({ name }) => name);
  if (plural) {
    const names = state.comparisonEntities.length
      ? state.comparisonEntities
      : state.lastComparedMovies.length
        ? state.lastComparedMovies
        : state.lastRecommendation.length
          ? state.lastRecommendation
          : state.lastAssistantMovies.length
            ? state.lastAssistantMovies
            : state.activeMovies.length
              ? state.activeMovies
              : recentMovies.length
                ? recentMovies
                : state.activeMovie
                  ? [state.activeMovie]
                  : [];
    const source: ConversationEntitySource =
      state.comparisonEntities.length || state.lastComparedMovies.length
        ? 'comparison_memory'
        : state.lastRecommendation.length
          ? 'recommendation_memory'
          : 'conversation_memory';

    return candidates('MOVIE', names, source);
  }
  const active =
    state.activeMovie ??
    (recentMovies.length === 1 ? recentMovies[0] : null) ??
    (state.activeMovies.length === 1 ? state.activeMovies[0] : null);

  return active ? candidates('MOVIE', [active], 'conversation_memory') : [];
};

const peopleCandidates = (state: ConversationState, plural: boolean): Candidate[] => {
  const recent = state.recentlyMentionedEntities
    .filter(({ type }) =>
      ['PERSON', 'ACTOR', 'DIRECTOR', 'WRITER', 'COMPOSER', 'PRODUCER'].includes(type),
    )
    .map(({ name }) => name);
  const names = unique([...recent, ...state.activePeople]);
  if (plural) return candidates('PERSON', names, 'conversation_memory');
  if (recent.length === 1) return candidates('PERSON', recent, 'conversation_memory');

  return names.length === 1 ? candidates('PERSON', names, 'conversation_memory') : [];
};

const franchiseCandidates = (state: ConversationState): Candidate[] => {
  if (state.activeFranchise)
    return candidates('FRANCHISE', [state.activeFranchise], 'franchise_memory');
  const names = unique([...state.activeFranchises]);

  return names.length === 1 ? candidates('FRANCHISE', names, 'franchise_memory') : [];
};

const roleCandidates = (
  state: ConversationState,
  type: Extract<QueryEntityType, 'ACTOR' | 'DIRECTOR'>,
): Candidate[] => {
  const linked = state.activeLinkedEntities
    .filter((entity) => entity.type === type)
    .map(({ title }) => title);
  const recent = state.recentlyMentionedEntities
    .filter((entity) => entity.type === type)
    .map(({ name }) => name);
  const names = unique([...recent, ...linked]);
  if (names.length === 1) return candidates(type, names, 'conversation_memory');

  return names.length === 0 && state.activePeople.length === 1
    ? candidates(type, state.activePeople, 'conversation_memory')
    : [];
};

const joined = (items: readonly Candidate[]): string =>
  items.map(({ name }) => name).join(' and ');

const resolvedEntity = (
  candidate: Candidate,
  confidence: number,
): ResolvedConversationEntity =>
  Object.freeze({
    type: candidate.type,
    name: candidate.name,
    normalizedName: candidate.name.trim(),
    source: candidate.source,
    confidence,
  });

const reference = (
  value: string,
  items: readonly Candidate[],
  status: ConversationReference['status'],
): ConversationReference =>
  Object.freeze({
    reference: value,
    resolvedTo: Object.freeze(items.map(({ name }) => name)),
    source: items[0]?.source ?? 'unresolved',
    status,
  });

const replace = (
  query: string,
  pattern: RegExp,
  items: readonly Candidate[],
  references: ConversationReference[],
  entities: ResolvedConversationEntity[],
  confidence: number,
  possessive = false,
  missingStatus: ConversationReference['status'] = 'UNRESOLVED',
): string => {
  const matches = [...query.matchAll(pattern)];
  if (!matches.length) return query;
  if (!items.length) {
    references.push(...matches.map((match) => reference(match[0], [], missingStatus)));

    return query;
  }
  const value = joined(items);
  references.push(...matches.map((match) => reference(match[0], items, 'RESOLVED')));
  entities.push(...items.map((item) => resolvedEntity(item, confidence)));

  return query.replace(pattern, possessive ? `${value}'s` : value);
};

const appendBeforePunctuation = (query: string, suffix: string): string => {
  const punctuation = query.match(/[?.!]$/u)?.[0] ?? '';
  const stem = punctuation ? query.slice(0, -1).trimEnd() : query.trimEnd();

  return `${stem}${suffix}${punctuation}`;
};

const deduplicateEntities = (
  entities: readonly ResolvedConversationEntity[],
): readonly ResolvedConversationEntity[] => {
  const result = new Map<string, ResolvedConversationEntity>();
  for (const entity of entities)
    result.set(`${entity.type}:${entity.normalizedName.toLocaleLowerCase()}`, entity);

  return Object.freeze([...result.values()]);
};

const unresolvedConfidence = (references: readonly ConversationReference[]): number => {
  if (!references.length) return 1;
  if (references.some(({ status }) => status === 'UNRESOLVED')) return 0;
  if (references.some(({ status }) => status === 'AMBIGUOUS')) return 0.25;

  return 0.98;
};

const immutableConstraints = (
  constraints: Readonly<Record<string, string | number | boolean | readonly string[]>>,
): Readonly<Record<string, string | number | boolean | readonly string[]>> =>
  Object.freeze(
    Object.fromEntries(
      Object.entries(constraints).map(([key, value]) => [
        key,
        Array.isArray(value) ? Object.freeze([...(value as readonly string[])]) : value,
      ]),
    ),
  );

export class ConversationContextService {
  static resolve(
    query: CanonicalQuery,
    state: ConversationState,
  ): ConversationResolutionResult {
    const rawQuery = query.originalQuery;
    let resolvedQuery = rawQuery;
    const entities: ResolvedConversationEntity[] = [];
    const references: ConversationReference[] = [];
    const constraints: Record<string, string | number | boolean | readonly string[]> = {};
    let recommendationSeedMovie: string | null = null;
    const constraintFollowUp =
      (state.previousTask === 'MOVIE_RECOMMENDATION' ||
        state.previousTask === 'DATABASE_STATISTICS') &&
      /^(?:and|also|but|with|it\s+should|they\s+should|make\s+(?:it|them))\b/iu.test(
        rawQuery.trim(),
      );
    if (constraintFollowUp) Object.assign(constraints, state.previousConstraints);

    const pluralMovies = movieCandidates(state, true);
    const singularMovie = movieCandidates(state, false);
    const pluralPeople = peopleCandidates(state, true);
    const singularPerson = peopleCandidates(state, false);
    const franchises = franchiseCandidates(state);
    const ambiguousMovie =
      !state.activeMovie &&
      unique([
        ...state.comparisonEntities,
        ...state.lastComparedMovies,
        ...state.activeMovies,
        ...state.recentlyMentionedEntities
          .filter(({ type }) => type === 'MOVIE')
          .map(({ name }) => name),
      ]).length > 1;
    const ambiguousPerson =
      unique([
        ...state.recentlyMentionedEntities
          .filter(({ type }) =>
            ['PERSON', 'ACTOR', 'DIRECTOR', 'WRITER', 'COMPOSER', 'PRODUCER'].includes(
              type,
            ),
          )
          .map(({ name }) => name),
        ...state.activePeople,
      ]).length > 1;

    resolvedQuery = replace(
      resolvedQuery,
      /\b(?:(?:the\s+)?first(?:\s+(?:one|movie|film))?|former)\b/giu,
      pluralMovies[0] ? [pluralMovies[0]] : [],
      references,
      entities,
      0.97,
    );
    resolvedQuery = replace(
      resolvedQuery,
      /\b(?:(?:the\s+)?second(?:\s+(?:one|movie|film))?|(?:the\s+)?other\s+one|latter)\b/giu,
      pluralMovies[1] ? [pluralMovies[1]] : [],
      references,
      entities,
      0.97,
    );
    resolvedQuery = replace(
      resolvedQuery,
      /\b(?:these|those|both)\s+(?:movies?|films?)\b/giu,
      pluralMovies,
      references,
      entities,
      0.97,
    );
    const director = roleCandidates(state, 'DIRECTOR');
    const actor = roleCandidates(state, 'ACTOR');
    resolvedQuery = replace(
      resolvedQuery,
      /\b(?:that|this|the)\s+director's\b/giu,
      director,
      references,
      entities,
      0.98,
      true,
      state.activePeople.length > 1 ? 'AMBIGUOUS' : 'UNRESOLVED',
    );
    resolvedQuery = replace(
      resolvedQuery,
      /\b(?:that|this|the)\s+director\b/giu,
      director,
      references,
      entities,
      0.98,
      false,
      state.activePeople.length > 1 ? 'AMBIGUOUS' : 'UNRESOLVED',
    );
    resolvedQuery = replace(
      resolvedQuery,
      /\b(?:that|this|the)\s+actor\b/giu,
      actor,
      references,
      entities,
      0.98,
      false,
      state.activePeople.length > 1 ? 'AMBIGUOUS' : 'UNRESOLVED',
    );
    resolvedQuery = replace(
      resolvedQuery,
      /\b(?:he|him|she|her)\b/giu,
      singularPerson,
      references,
      entities,
      0.98,
      false,
      ambiguousPerson ? 'AMBIGUOUS' : 'UNRESOLVED',
    );
    resolvedQuery = replace(
      resolvedQuery,
      /\b(?:his|hers)\b/giu,
      singularPerson,
      references,
      entities,
      0.98,
      true,
      ambiguousPerson ? 'AMBIGUOUS' : 'UNRESOLVED',
    );

    const peopleContext =
      /\b(?:person|people|director|directed?|actor|writer|composer|awards?|films?\s+did)\b/iu.test(
        rawQuery,
      );
    const pluralReferent =
      peopleContext || (!pluralMovies.length && pluralPeople.length)
        ? pluralPeople
        : pluralMovies;
    resolvedQuery = replace(
      resolvedQuery,
      /\b(?:they|them|these\s+people|those\s+people)\b/giu,
      pluralReferent,
      references,
      entities,
      0.95,
    );

    const relationship = rawQuery.match(/\b(?:the\s+)?(sequel|prequel)\b/iu);
    if (relationship) {
      const relationshipCandidates = franchises.length ? franchises : singularMovie;
      if (relationshipCandidates.length) {
        resolvedQuery = resolvedQuery.replace(
          /\b(?:the\s+)?(?:sequel|prequel)\b/iu,
          `${relationship[1]!.toLocaleLowerCase()} to ${joined(relationshipCandidates)}`,
        );
        references.push(reference(relationship[0], relationshipCandidates, 'RESOLVED'));
        entities.push(
          ...relationshipCandidates.map((item) =>
            resolvedEntity(item, franchises.length ? 0.96 : 0.9),
          ),
        );
        constraints.relationship = relationship[1]!.toLocaleLowerCase();
      } else {
        references.push(reference(relationship[0], [], 'UNRESOLVED'));
      }
    }

    resolvedQuery = replace(
      resolvedQuery,
      /\bits\b/giu,
      singularMovie,
      references,
      entities,
      0.98,
      true,
      ambiguousMovie ? 'AMBIGUOUS' : 'UNRESOLVED',
    );
    resolvedQuery = replace(
      resolvedQuery,
      constraintFollowUp
        ? /\b(?:this\s+movie|that\s+movie|the\s+movie)\b/giu
        : /\b(?:this\s+movie|that\s+movie|the\s+movie|it|this|that)\b/giu,
      singularMovie,
      references,
      entities,
      0.98,
      false,
      ambiguousMovie ? 'AMBIGUOUS' : 'UNRESOLVED',
    );

    const similarFollowUp =
      /\b(?:similar\s+(?:movies?|films?)|movies?\s+like\s+(?:it|that|this))\b/iu.test(
        rawQuery,
      );
    if (similarFollowUp && singularMovie.length) {
      const seed = singularMovie[0]!;
      recommendationSeedMovie = seed.name;
      constraints.recommendationSeedMovie = seed.name;
      if (!entities.some(({ name }) => name === seed.name))
        entities.push(resolvedEntity(seed, 0.98));
      if (!references.some(({ resolvedTo }) => resolvedTo.includes(seed.name)))
        references.push(reference('similar movies', [seed], 'RESOLVED'));
      if (!resolvedQuery.toLocaleLowerCase().includes(seed.name.toLocaleLowerCase()))
        resolvedQuery = resolvedQuery.replace(
          /\bsimilar\s+(?:movies?|films?)\b/iu,
          `movies similar to ${seed.name}`,
        );
    } else if (similarFollowUp && !singularMovie.length) {
      references.push(reference('similar movies', [], 'UNRESOLVED'));
    }

    const implicitMovieFollowUp =
      /^(?:and\b|also\b|what\s+about\b|how\s+about\b)/iu.test(rawQuery) &&
      /\b(?:budget|box\s+office|collection|director|directed|plot|ending|cast|awards?|runtime|release|rating|reviews?|music)\b/iu.test(
        rawQuery,
      );
    if (implicitMovieFollowUp) {
      if (singularMovie.length) {
        const movie = singularMovie[0]!;
        if (!resolvedQuery.toLocaleLowerCase().includes(movie.name.toLocaleLowerCase()))
          resolvedQuery = appendBeforePunctuation(resolvedQuery, ` for ${movie.name}`);
        references.push(reference('implicit follow-up', [movie], 'RESOLVED'));
        entities.push(resolvedEntity(movie, 0.95));
        if (
          state.previousTask === 'MOVIE_RECOMMENDATION' ||
          state.previousTask === 'DATABASE_STATISTICS'
        )
          Object.assign(constraints, state.previousConstraints);
      } else {
        references.push(reference('implicit follow-up', [], 'UNRESOLVED'));
      }
    }

    const comparisonCounterpart = resolvedQuery
      .match(/\bcompare\b.+?\bwith\s+([^?.!,]+)(?:[?.!,]|$)/iu)?.[1]
      ?.trim();
    if (
      comparisonCounterpart &&
      /^\p{Lu}[\p{L}\p{N}'’:-]*(?:\s+[\p{Lu}\p{L}\p{N}'’:-]+)*$/u.test(
        comparisonCounterpart,
      )
    ) {
      const counterpart: Candidate = {
        type: 'MOVIE',
        name: comparisonCounterpart,
        source: 'current_query',
      };
      entities.push(resolvedEntity(counterpart, 0.9));
      constraints.comparisonEntities = unique([
        ...entities
          .filter(({ type }) => type === 'MOVIE')
          .map(({ normalizedName }) => normalizedName),
        comparisonCounterpart,
      ]);
    }

    const resolvedEntities = deduplicateEntities(entities);

    return Object.freeze({
      rawQuery,
      resolvedQuery,
      resolvedEntities,
      resolvedConstraints: immutableConstraints(constraints),
      conversationReferences: Object.freeze(references),
      recommendationSeedMovie,
      previousTask: state.previousTask,
      confidence: unresolvedConfidence(references),
    });
  }
}
