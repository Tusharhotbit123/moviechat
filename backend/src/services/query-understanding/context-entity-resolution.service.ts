import type { ConversationState } from '@/interfaces/conversations';
import {
  contextResolutionSchema,
  type ActiveContext,
  type ContextDependency,
  type ContextResolution,
} from '@/interfaces/query-understanding';
import { logger } from '@/logger';
import type { ReasoningTracer } from './reasoning-planner.service.js';

const singularReference = /\b(it|its|this movie|that movie|this film|that film|this(?!\s+franchise)|that(?!\s+franchise))\b/gi;
const pluralReference = /\b(they|them|their|those|these)\b/gi;
const franchiseReference = /\b((?:this|that|the)\s+franchise)\b/gi;
const sequenceReference = /\b(?:the\s+)?(sequel|prequel)\b/i;
const ordinalReference = /\b(?:the\s+)?(first|second|1st|2nd)(?:\s+(?:one|movie|film))\b/i;
const omittedMovieFollowUp = /^(?:who (?:are|were) the actors|who directed|what (?:is|was) the (?:budget|runtime|ending|plot|cast)|tell me more|how did (?:it )?(?:end|sink)|where was (?:it )?(?:going|filmed)|would you recommend)(?:\s+(?:it|this|that))?[!?.]*$/i;
const resetPattern = /^(?:reset|start over|new topic|clear context|forget (?:that|everything|the conversation))[!?.]*$/i;
const noOpTracer: ReasoningTracer = {
  startSpan: () => ({
    setAttribute: () => undefined,
    recordException: () => undefined,
    end: () => undefined,
  }),
};

const unique = (values: string[]): string[] => [...new Set(values.filter(Boolean))];
const listText = (values: string[]): string =>
  values.length <= 2
    ? values.join(' or ')
    : `${values.slice(0, -1).join(', ')}, or ${values.at(-1)}`;
const conjunctiveList = (values: string[]): string =>
  values.length <= 2
    ? values.join(' and ')
    : `${values.slice(0, -1).join(', ')}, and ${values.at(-1)}`;

const freshList = (
  values: string[],
  recordedTurn: number | null,
  currentTurn: number,
  maxAge: number,
): string[] =>
  recordedTurn !== null && currentTurn - recordedTurn <= maxAge
    ? [...values] : [];

const contextFor = (state: ConversationState): ActiveContext => {
  const recommendations = freshList(
    state.lastRecommendation,
    state.lastRecommendationTurn,
    state.turnIndex,
    3,
  );
  const comparison = freshList(
    state.lastComparedMovies,
    state.lastComparisonTurn,
    state.turnIndex,
    4,
  );
  const genre = state.activeGenre ?? (typeof state.lastQueryPlan?.filters.genre === 'string'
    ? state.lastQueryPlan.filters.genre
    : Array.isArray(state.lastQueryPlan?.filters.genre)
      ? state.lastQueryPlan.filters.genre[0] ?? null : null);
  const people = unique([
    ...state.activePeople,
    ...([state.lastQueryPlan?.filters.director].flat()
      .filter((value): value is string => typeof value === 'string')),
    ...([state.lastQueryPlan?.filters.actor].flat()
      .filter((value): value is string => typeof value === 'string')),
  ]);
  const currentTopic = comparison.length
    ? 'COMPARISON'
    : recommendations.length
      ? 'RECOMMENDATION'
      : state.activeMovie
        ? 'MOVIE'
        : people.length
          ? 'PERSON'
          : genre
            ? 'GENRE' : 'GENERAL_CHAT';

  return {
    currentMovie: state.activeMovie,
    currentMovies: unique([
      ...(state.activeMovie ? [state.activeMovie] : []),
      ...state.activeEntities,
    ]),
    currentFranchise: state.activeFranchise,
    currentPeople: people,
    currentRecommendationList: recommendations,
    currentComparison: comparison,
    currentGenre: genre,
    currentTopic,
    previousSemanticFrame: state.semanticHistory.at(-1) ?? (state.lastQueryPlan
      ? {
        intent: state.lastQueryPlan.intent,
        entities: state.lastQueryPlan.entities,
        section: state.lastQueryPlan.section,
        rewrittenQuery: state.lastQueryPlan.rewrittenQuery,
      } : null),
    currentLinkedEntities: state.activeLinkedEntities ?? [],
  };
};

export class ContextEntityResolutionEngine {
  static resolve(
    query: string,
    state: ConversationState,
    dependencies: { tracer?: ReasoningTracer } = {},
  ): ContextResolution {
    const startedAt = performance.now();
    const span = (dependencies.tracer ?? noOpTracer)
      .startSpan('moviechat.context_resolution.resolve');
    const original = query.trim().replace(/\s+([!?.,])/g, '$1');
    if (resetPattern.test(original)) {
      const reset = contextResolutionSchema.parse({
        originalQuery: query,
        dependency: 'INDEPENDENT',
        resolvedEntities: [],
        resolvedPronouns: {},
        unresolvedReferences: [],
        activeContext: {
          currentMovie: null,
          currentMovies: [],
          currentFranchise: null,
          currentPeople: [],
          currentRecommendationList: [],
          currentComparison: [],
          currentGenre: null,
          currentTopic: 'GENERAL_CHAT',
          previousSemanticFrame: null,
        },
        rewrittenQuery: 'Start a new conversation without prior movie context.',
        confidence: 1,
      });
      span.setAttribute('context.dependency', reset.dependency);
      span.setAttribute('context.confidence', reset.confidence);
      span.end();
      logger.info(
        { ...reset, latencyMs: Math.round(performance.now() - startedAt) },
        'Context resolution completed',
      );

      return reset;
    }

    const activeContext = contextFor(state);
    let dependency: ContextDependency = 'INDEPENDENT';
    let resolvedEntities: string[] = [];
    const resolvedPronouns: Record<string, string> = {};
    let rewrittenQuery = original;
    const comparison = activeContext.currentComparison;
    const recommendations = activeContext.currentRecommendationList;
    const vagueWhy = /^why[!?.]*$/i.test(original);
    const whichOne = /\bwhich one\b/i.test(original);
    const otherOne = /\b(?:the\s+)?other\s+one\b/i.test(original);
    const unresolvedReferences: string[] = [];
    const orderedCandidates = recommendations.length
      ? recommendations
      : comparison.length
        ? comparison
        : state.lastAssistantMovies.length
          ? state.lastAssistantMovies
          : activeContext.currentMovies;
    const ordinal = original.match(ordinalReference);
    const sequence = (
      /^(?:what|how)\s+about\s+(?:the\s+)?(?:sequel|prequel)\b/i.test(original)
      || /^(?:and|then)\s+(?:the\s+)?(?:sequel|prequel)\b/i.test(original)
      || /^(?:the\s+)?(?:sequel|prequel)[!?.]*$/i.test(original)
      || /\b(?:sequel|prequel)\s+(?:to|of)\s+(?:it|that movie|this movie)\b/i
        .test(original)
    ) ? original.match(sequenceReference) : null;
    const franchiseMatches = [...original.matchAll(franchiseReference)];

    if (ordinal) {
      const index = /^(?:second|2nd)$/i.test(ordinal[1] ?? '') ? 1 : 0;
      const target = orderedCandidates[index];
      if (target) {
        dependency = 'FOLLOW_UP';
        resolvedEntities.push(target);
        resolvedPronouns[ordinal[0].toLocaleLowerCase()] = target;
        rewrittenQuery = original.replace(ordinalReference, target);
      } else {
        dependency = 'CLARIFICATION';
        unresolvedReferences.push(ordinal[0]);
      }
    } else if (sequence) {
      if (activeContext.currentMovie) {
        dependency = 'FOLLOW_UP';
        resolvedEntities.push(activeContext.currentMovie);
        resolvedPronouns[sequence[0].toLocaleLowerCase()] = activeContext.currentMovie;
        rewrittenQuery = original.replace(
          sequenceReference,
          `the ${sequence[1]?.toLocaleLowerCase()} to ${activeContext.currentMovie}`,
        );
      } else {
        dependency = 'CLARIFICATION';
        unresolvedReferences.push(sequence[0]);
      }
    } else if (franchiseMatches.length) {
      if (activeContext.currentFranchise) {
        dependency = 'FOLLOW_UP';
        resolvedEntities.push(activeContext.currentFranchise);
        for (const match of franchiseMatches) {
          resolvedPronouns[match[0].toLocaleLowerCase()] =
            activeContext.currentFranchise;
          rewrittenQuery = rewrittenQuery.replace(
            new RegExp(`\\b${match[0].replace(/\s+/g, '\\s+')}\\b`, 'i'),
            activeContext.currentFranchise,
          );
        }
      } else {
        dependency = 'CLARIFICATION';
        unresolvedReferences.push(...franchiseMatches.map((match) => match[0]));
      }
    } else if (otherOne && !comparison.length && !recommendations.length) {
      dependency = 'CLARIFICATION';
      unresolvedReferences.push(original.match(/\b(?:the\s+)?other\s+one\b/i)?.[0]
        ?? 'the other one');
    } else if ((vagueWhy || whichOne || /\bwhich (?:movie|series)\b/i.test(original))
      && comparison.length >= 2) {
      dependency = 'FOLLOW_UP';
      resolvedEntities = comparison;
      rewrittenQuery = vagueWhy
        ? `Why is ${comparison[0]} considered better than ${comparison[1]}?`
        : `${original.replace(/\bwhich one\b/i, 'Which movie')} Compare ${listText(comparison)}.`;
      resolvedPronouns['which one'] = listText(comparison);
    } else if (whichOne && recommendations.length) {
      dependency = 'FOLLOW_UP';
      resolvedEntities = recommendations;
      rewrittenQuery = `Which movie among ${listText(recommendations)} should I watch first?`;
      resolvedPronouns['which one'] = listText(recommendations);
    } else {
      const singularMatches = [...original.matchAll(singularReference)];
      const pluralMatches = [...original.matchAll(pluralReference)];
      const localPluralAnaphora =
        /\b(?:list|show|find)\b.+\b(?:then|and)\s+explain\s+(?:them|those|these)\b/i
          .test(original);
      const castPossessive = /\btheir names\b/i.test(original)
        && activeContext.currentMovie
        && state.activeTopic === 'CAST';
      if (castPossessive) {
        dependency = 'FOLLOW_UP';
        resolvedEntities.push(activeContext.currentMovie as string);
        resolvedPronouns.their = `the cast of ${activeContext.currentMovie}`;
        rewrittenQuery = `What were the actors' names in ${activeContext.currentMovie}?`;
      }

      if (singularMatches.length) {
        const target = activeContext.currentMovie
          ?? (recommendations.length === 1 ? recommendations[0] : null);
        if (target) {
          dependency = 'FOLLOW_UP';
          resolvedEntities.push(target);
          for (const match of singularMatches) {
            const token = match[0];
            resolvedPronouns[token.toLocaleLowerCase()] = target;
            rewrittenQuery = rewrittenQuery.replace(
              new RegExp(`\\b${token.replace(/\s+/g, '\\s+')}\\b`, 'i'),
              /its/i.test(token) ? `${target}'s` : target,
            );
          }
        } else {
          dependency = 'CLARIFICATION';
          unresolvedReferences.push(...singularMatches.map((match) => match[0]));
        }
      }

      if (pluralMatches.length && !castPossessive && !localPluralAnaphora) {
        const targets = comparison.length >= 2
          ? comparison : recommendations.length >= 2
            ? recommendations : state.lastAssistantMovies.length >= 2
              ? state.lastAssistantMovies : activeContext.currentMovies;
        if (targets.length >= 2) {
          dependency = 'FOLLOW_UP';
          resolvedEntities.push(...targets);
          for (const match of pluralMatches)
            resolvedPronouns[match[0].toLocaleLowerCase()] = listText(targets);
          rewrittenQuery = /\b(?:rate|rating|better|best|compare|difference)\b/i
            .test(original)
            ? `Compare the quality of ${conjunctiveList(targets)}.`
            : `${original} regarding ${listText(targets)}.`;
        } else {
          dependency = 'CLARIFICATION';
          unresolvedReferences.push(...pluralMatches.map((match) => match[0]));
        }
      }

      if (!singularMatches.length && !pluralMatches.length
        && omittedMovieFollowUp.test(original)) {
        if (activeContext.currentMovie) {
          dependency = 'FOLLOW_UP';
          resolvedEntities.push(activeContext.currentMovie);
          rewrittenQuery = /\btell me more\b/i.test(original)
            ? `Tell me more about ${activeContext.currentMovie}.`
            : `${original.replace(/[?.!]+$/, '')} in ${activeContext.currentMovie}?`;
        } else {
          dependency = 'CLARIFICATION';
          unresolvedReferences.push(original);
        }
      }

      if (/^how many (?:are there|movies?|films?)?[!?.]*$/i.test(original)
        && activeContext.currentFranchise) {
        dependency = 'FOLLOW_UP';
        resolvedEntities.push(activeContext.currentFranchise);
        rewrittenQuery = `How many movies are in the ${activeContext.currentFranchise} franchise?`;
        resolvedPronouns['how many'] = activeContext.currentFranchise;
      }

      if (vagueWhy && activeContext.currentMovie) {
        dependency = 'FOLLOW_UP';
        resolvedEntities.push(activeContext.currentMovie);
        const previous = state.lastQueryPlan?.rewrittenQuery;
        rewrittenQuery = previous
          ? `Why? Regarding the previous question "${previous}" about ${activeContext.currentMovie}.`
          : `Why regarding ${activeContext.currentMovie}?`;
      }
    }

    resolvedEntities = unique(resolvedEntities);
    const confidence = dependency === 'CLARIFICATION'
      ? 0.3
      : dependency === 'INDEPENDENT'
        ? 0.96
        : Math.max(0.65, 0.96 - Math.max(
          state.lastRecommendationTurn === null
            ? 0 : state.turnIndex - state.lastRecommendationTurn,
          state.lastComparisonTurn === null
            ? 0 : state.turnIndex - state.lastComparisonTurn,
        ) * 0.05);
    const result = contextResolutionSchema.parse({
      originalQuery: query,
      dependency,
      resolvedEntities,
      resolvedPronouns,
      unresolvedReferences: unique(unresolvedReferences),
      activeContext,
      rewrittenQuery: dependency === 'CLARIFICATION' ? original : rewrittenQuery,
      confidence,
    });
    span.setAttribute('context.dependency', result.dependency);
    span.setAttribute('context.resolved_entity_count', result.resolvedEntities.length);
    span.setAttribute('context.confidence', result.confidence);
    span.end();
    logger.info({
      originalQuery: query,
      conversationDependency: result.dependency,
      currentContext: result.activeContext,
      resolvedEntities: result.resolvedEntities,
      resolvedPronouns: result.resolvedPronouns,
      rewrittenQuery: result.rewrittenQuery,
      confidence: result.confidence,
      latencyMs: Math.round(performance.now() - startedAt),
    }, 'Context resolution completed');

    return result;
  }
}
