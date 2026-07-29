import {
  answerContextSchema,
  type AnswerContext,
  type AnswerType,
  type StructuredEvidence,
} from '@/interfaces/answers';
import type { ConversationState } from '@/interfaces/conversations';
import type { EvidenceItem } from '@/interfaces/evidence';
import type { ExecutionResult } from '@/interfaces/execution';
import { Intent, type QueryPlan } from '@/interfaces/query-understanding';
import { logger } from '@/logger';

export interface AnswerComposerInput {
  query: string;
  plan: QueryPlan;
  execution: ExecutionResult;
  conversationState: ConversationState;
  history: Array<{ role: string; content: string }>;
  summary?: string | null | undefined;
  evidence?: EvidenceItem[];
}

const typeFor = (query: string, plan: QueryPlan): AnswerType => {
  if (plan.intent === Intent.GENERAL_CHAT)
    return /\b(?:introduce yourself|who are you)\b/i.test(query)
      ? 'INTRODUCTION' : 'GENERAL_CHAT';
  if ([Intent.RECOMMENDATION, Intent.LIST_RECOMMENDATION, Intent.SIMILAR_MOVIES]
    .includes(plan.intent)) return 'RECOMMENDATION';
  if (plan.intent === Intent.COMPARISON) return 'COMPARISON';
  if (plan.intent === Intent.DISCOVERY) return 'SEARCH_RESULTS';
  if (/\btrivia|fun facts?\b/i.test(query)) return 'TRIVIA';
  if (/\btimeline|chronolog/i.test(query)) return 'TIMELINE';
  const section = plan.section?.toLocaleLowerCase() ?? '';
  if (section === 'summary' || section === 'overview' || section === 'lead')
    return 'SUMMARY';
  if (section === 'plot' || section === 'story') return 'PLOT';
  if (section === 'ending') return 'ENDING';
  if (section === 'cast' || section === 'actors' || section === 'characters')
    return 'CAST';
  if (section === 'director') return 'DIRECTOR';
  if (/\b(?:budget|runtime|awards?|box office|director|cast)\b.*\b(?:and|,)\b/i.test(query))
    return 'FACT_COLLECTION';
  if ([Intent.MOVIE_FACT, Intent.ENTITY_INFO, Intent.SECTION_QUERY]
    .includes(plan.intent)) return 'FACT';

  return 'UNKNOWN';
};

const strategyFor: Record<AnswerType, {
  goal: string;
  strategy: string;
  structure: string[];
}> = {
  SUMMARY: {
    goal: 'Give a concise narrative overview of the primary movie.',
    strategy: 'SUMMARY_NARRATIVE',
    structure: ['Short overview', 'Main story', 'Themes'],
  },
  PLOT: {
    goal: 'Explain the plot chronologically using relevant story evidence.',
    strategy: 'CHRONOLOGICAL_PLOT',
    structure: ['Setup', 'Major characters', 'Conflict', 'Resolution if spoilers permit'],
  },
  ENDING: {
    goal: 'Explain the ending and its meaning directly.',
    strategy: 'ENDING_EXPLANATION',
    structure: ['Ending events', 'Character consequences', 'Meaning and themes'],
  },
  FACT: {
    goal: 'Answer the requested movie fact directly with verified information.',
    strategy: 'DIRECT_VERIFIED_FACT',
    structure: ['Direct answer', 'One supporting detail if useful'],
  },
  FACT_COLLECTION: {
    goal: 'Answer every requested factual property with verified information.',
    strategy: 'VERIFIED_FACT_LIST',
    structure: ['One bullet per requested fact'],
  },
  TRIVIA: {
    goal: 'Present verified, relevant movie trivia.',
    strategy: 'CURATED_TRIVIA',
    structure: ['Concise trivia bullets', 'Context only when useful'],
  },
  CAST: {
    goal: 'Identify the requested cast members and roles.',
    strategy: 'CAST_FACTS',
    structure: ['Actor', 'Character or role', 'Relevant note'],
  },
  DIRECTOR: {
    goal: 'Identify the director and answer the requested directing question.',
    strategy: 'DIRECTOR_FACT',
    structure: ['Director', 'Relevant context'],
  },
  TIMELINE: {
    goal: 'Explain events in chronological order.',
    strategy: 'CHRONOLOGICAL_TIMELINE',
    structure: ['Ordered events', 'Important causal links'],
  },
  COMPARISON: {
    goal: 'Compare every requested movie consistently and reach a supported synthesis.',
    strategy: 'DIMENSION_ALIGNED_COMPARISON',
    structure: [
      'Story', 'Tone', 'Genre', 'Themes', 'Cast', 'Director',
      'Production', 'Strengths', 'Weaknesses',
    ],
  },
  RECOMMENDATION: {
    goal: 'Recommend ranked movies and explain why each matches the request.',
    strategy: 'CONSTRAINT_AWARE_RECOMMENDATION',
    structure: ['Movie', 'Reason', 'Similarity', 'Runtime', 'Genre'],
  },
  SEARCH_RESULTS: {
    goal: 'Present the most relevant matching movies.',
    strategy: 'RANKED_SEARCH_RESULTS',
    structure: ['Movie', 'Match reason', 'Key metadata'],
  },
  GENERAL_CHAT: {
    goal: 'Respond naturally to the conversational request.',
    strategy: 'NATURAL_CONVERSATION',
    structure: ['Natural response'],
  },
  INTRODUCTION: {
    goal: 'Introduce MovieChat and its movie capabilities.',
    strategy: 'ASSISTANT_INTRODUCTION',
    structure: ['Identity', 'Capabilities', 'Invitation'],
  },
  UNKNOWN: {
    goal: 'Answer the user clearly using only the supplied context.',
    strategy: 'SAFE_DEFAULT',
    structure: ['Direct response'],
  },
};

const importanceFor = (
  item: EvidenceItem,
  answerType: AnswerType,
  requestedSection: string | null,
): StructuredEvidence['importance'] => {
  const section = item.section?.toLocaleLowerCase() ?? '';
  if (requestedSection && section === requestedSection.toLocaleLowerCase())
    return 'HIGH';
  if (answerType === 'SUMMARY' && ['summary', 'lead', 'plot', 'themes'].includes(section))
    return 'HIGH';
  if (answerType === 'COMPARISON' || answerType === 'RECOMMENDATION')
    return item.confidence >= 0.7 ? 'HIGH' : 'MEDIUM';

  return item.confidence >= 0.75 ? 'HIGH'
    : item.confidence >= 0.5 ? 'MEDIUM' : 'LOW';
};

const normalizedFact = (value: string): string =>
  value.toLocaleLowerCase().replace(/\s+/g, ' ').replace(/[^\p{L}\p{N}\s]/gu, '').trim();

const curateEvidence = (
  items: EvidenceItem[],
  answerType: AnswerType,
  requestedSection: string | null,
): { evidence: StructuredEvidence[]; removed: number } => {
  const retained: StructuredEvidence[] = [];
  const normalized: string[] = [];
  const relevantSections: Partial<Record<AnswerType, string[]>> = {
    SUMMARY: ['summary', 'detailed_summary', 'lead', 'overview', 'plot', 'themes'],
    PLOT: ['plot', 'story', 'summary', 'characters', 'timeline'],
    ENDING: ['ending', 'plot', 'themes'],
    CAST: ['cast', 'actors', 'characters'],
    DIRECTOR: ['director', 'crew', 'summary', 'production'],
    TIMELINE: ['timeline', 'plot', 'story'],
    TRIVIA: ['trivia', 'production', 'behind_the_scenes', 'filming'],
  };
  const allowedSections = relevantSections[answerType];
  const sorted = [...items]
    .filter(({ confidence, text, section }) => {
      if (confidence < 0.3 || !text.trim()) return false;
      const normalizedSection = section?.toLocaleLowerCase() ?? '';
      if (requestedSection)
        return normalizedSection === requestedSection.toLocaleLowerCase()
          || answerType === 'ENDING' && ['plot', 'themes'].includes(normalizedSection);

      return !allowedSections?.length
        || !normalizedSection
        || allowedSections.includes(normalizedSection);
    })
    .sort((left, right) => right.confidence - left.confidence
      || right.score - left.score);

  for (const item of sorted) {
    const key = normalizedFact(item.text);
    if (!key || normalized.some((existing) =>
      existing === key || existing.includes(key) || key.includes(existing)))
      continue;
    normalized.push(key);
    retained.push({
      movie: item.provenance.title || null,
      movieId: item.movieId,
      section: item.section,
      importance: importanceFor(item, answerType, requestedSection),
      evidence: item.text.trim(),
      source: {
        chunkId: item.provenance.chunkId,
        documentId: item.provenance.documentId,
        title: item.provenance.title,
        uri: item.provenance.wikipediaUrl,
      },
      confidence: item.confidence,
    });
  }
  retained.sort((left, right) => {
    const order = { HIGH: 0, MEDIUM: 1, LOW: 2 };

    return order[left.importance] - order[right.importance]
      || right.confidence - left.confidence;
  });

  return {
    evidence: retained.slice(0, 5),
    removed: items.length - Math.min(retained.length, 5),
  };
};

const movieRows = (execution: ExecutionResult): Array<Record<string, unknown>> =>
  Array.isArray(execution.structuredData.movies)
    ? execution.structuredData.movies.filter(
      (movie): movie is Record<string, unknown> =>
        Boolean(movie) && typeof movie === 'object',
    ) : [];

const compactRecord = (record: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(record).slice(0, 14).map(([key, value]) => [
    key,
    typeof value === 'string' ? value.slice(0, 500)
      : Array.isArray(value) ? value.slice(0, 10)
        : value,
  ]));

export class AnswerComposer {
  static answerTypeFor(query: string, plan: QueryPlan): AnswerType {
    return typeFor(query, plan);
  }

  static compose(input: AnswerComposerInput): AnswerContext {
    const startedAt = performance.now();
    const answerType = typeFor(input.query, input.plan);
    const strategy = strategyFor[answerType];
    const curated = curateEvidence(
      input.evidence ?? input.execution.evidence?.items ?? [],
      answerType,
      input.plan.section,
    );
    const linkedMovies = (input.plan.linkedEntities ?? [])
      .filter(({ type }) => type === 'MOVIE');
    const primaryMovie = linkedMovies.find(({ id }) =>
      id === input.plan.anchorMovie?.id) ?? linkedMovies[0];
    const rows = movieRows(input.execution);
    const primaryMetadataRow = rows.find((row) =>
      String(row.id ?? row.movieId ?? '') === primaryMovie?.id
      || String(row.title ?? '').toLocaleLowerCase()
        === primaryMovie?.title.toLocaleLowerCase());
    const primaryMetadata = primaryMetadataRow
      ? compactRecord(primaryMetadataRow) : undefined;
    const recommendations = answerType === 'RECOMMENDATION'
      || answerType === 'SEARCH_RESULTS'
      ? rows.slice(0, 10).map(compactRecord) : undefined;
    const spoilerPreference = answerType === 'ENDING'
      ? 'ALLOW' : input.conversationState.answerPreferences.spoilerPreference;
    const context = answerContextSchema.parse({
      answerType,
      answerGoal: strategy.goal,
      ...(primaryMovie ? { primaryMovie } : {}),
      relatedMovies: primaryMovie
        ? linkedMovies.filter(({ id }) => id !== primaryMovie.id)
        : linkedMovies,
      evidence: curated.evidence,
      relevantFacts: curated.evidence.map(({ evidence }) => evidence),
      ...(primaryMetadata ? { metadata: primaryMetadata } : {}),
      ...(recommendations ? { recommendations } : {}),
      conversationContext: {
        summary: input.summary ?? null,
        activeMovie: input.conversationState.activeMovie,
        activeTopic: input.conversationState.activeTopic,
        recentTurns: input.history.slice(-6)
          .filter((turn): turn is { role: 'user' | 'assistant'; content: string } =>
            turn.role === 'user' || turn.role === 'assistant'),
        preferences: {
          ...input.conversationState.answerPreferences,
          spoilerPreference,
        },
      },
      constraints: input.plan.filters,
      suggestedResponseStructure: strategy.structure,
      promptStrategy: strategy.strategy,
      allowGeneralKnowledge: answerType === 'RECOMMENDATION'
        || answerType === 'GENERAL_CHAT'
        || answerType === 'INTRODUCTION',
    });
    logger.info({
      answerType: context.answerType,
      promptStrategy: context.promptStrategy,
      evidenceCount: (input.evidence ?? input.execution.evidence?.items ?? []).length,
      evidenceRemoved: curated.removed,
      evidenceRetained: context.evidence.length,
      finalContextSize: JSON.stringify(context).length,
      promptReductionPercent: (input.evidence ?? input.execution.evidence?.items ?? []).length
        ? Math.max(0, 100 - context.evidence.length
          / (input.evidence ?? input.execution.evidence?.items ?? []).length * 100)
        : 0,
      answerLength: context.conversationContext.preferences.answerLength,
      latencyMs: Math.round(performance.now() - startedAt),
    }, 'Answer context composed');

    return context;
  }
}
