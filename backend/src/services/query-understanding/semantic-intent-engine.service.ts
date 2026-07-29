import type { ConversationState } from '@/interfaces/conversations';
import {
  semanticIntentInputSchema,
  semanticIntentSchema,
  type PropertyType,
  type MovieQueryRelationship,
  type SemanticIntent,
  type SemanticIntentInput,
  type SemanticTask,
} from '@/interfaces/query-understanding';
import { logger } from '@/logger';
import type { ReasoningTracer } from './reasoning-planner.service.js';
import { ContextEntityResolutionEngine } from './context-entity-resolution.service.js';
import { EntityExtractionEngine } from './entity-extraction-engine.service.js';
import { MovieQueryIRCompiler } from './movie-query-ir-compiler.service.js';

const propertyPatterns: Array<[RegExp, PropertyType]> = [
  [/\bbox\s*office\b|\bhow\s+much\b.*\b(?:make|made|earn|earned|gross|grossed)\b|\b(?:gross|grossed|earned|revenue)\b.*\b(?:worldwide|domestic|money|dollars?)\b/i, 'BOX_OFFICE'],
  [/\bbudget\b/i, 'BUDGET'],
  [/\bruntime|running\s+time|how\s+long\b/i, 'RUNTIME'],
  [/\brelease\s+date|what\s+year|when\s+was.*released\b/i, 'RELEASE_DATE'],
  [/\bdirector|directed\b/i, 'DIRECTOR'],
  [/\bwriter|written\b/i, 'WRITER'],
  [/\bcast|actors?|starring\b/i, 'CAST'],
  [/\bcrew\b/i, 'CREW'],
  [/\bmusic|score|composer\b/i, 'MUSIC'],
  [/\bawards?|oscars?\b/i, 'AWARDS'],
  [/\bplot|story\b/i, 'PLOT'],
  [/\b(?:ending|end)\b/i, 'ENDING'],
  [/\breception|reviews?|critical\s+response\b/i, 'RECEPTION'],
  [/\bfilming|filmed\b/i, 'FILMING'],
  [/\bproduction\b/i, 'PRODUCTION'],
  [/\bmarketing\b/i, 'MARKETING'],
  [/\blegacy\b/i, 'LEGACY'],
  [/\brating|rated\b/i, 'RATING'],
  [/\blanguage\b/i, 'LANGUAGE'],
  [/\bcountry\b/i, 'COUNTRY'],
  [/\btrivia|fun facts?\b/i, 'TRIVIA'],
  [/\btimeline|chronolog/i, 'TIMELINE'],
  [/\b(?:who\s+played|played\s+by|portrayed(?:\s+by)?)\b/i, 'CHARACTER'],
  [/\bfilmography\b/i, 'FILMOGRAPHY'],
];

const sectionPatterns: Array<[RegExp, SemanticIntent['section']]> = [
  [/\b(?:detailed\s+)?summary|overview|synopsis\b/i, 'LEAD'],
  [/\bplot\b/i, 'PLOT'],
  [/\bcast\b/i, 'CAST'],
  [/\bdevelopment\b/i, 'DEVELOPMENT'],
  [/\bfilming\b/i, 'FILMING'],
  [/\bproduction\b/i, 'PRODUCTION'],
  [/\bmarketing\b/i, 'MARKETING'],
  [/\brelease\b/i, 'RELEASE'],
  [/\bcritical\s+response\b/i, 'CRITICAL_RESPONSE'],
  [/\breception|reviews?\b/i, 'RECEPTION'],
  [/\bbox\s*office\b/i, 'BOX_OFFICE'],
  [/\bawards?\b/i, 'AWARDS'],
  [/\blegacy\b/i, 'LEGACY'],
  [/\bsoundtrack|score\b/i, 'SOUNDTRACK'],
  [/\bscientific\s+accuracy\b/i, 'SCIENTIFIC_ACCURACY'],
  [/\bthemes?\b/i, 'THEMES'],
  [/\bending\b/i, 'ENDING'],
];

const genreAliases: Record<string, string> = {
  'science fiction': 'Science Fiction',
  'sci fi': 'Science Fiction',
  'sci-fi': 'Science Fiction',
  comedy: 'Comedy',
  horror: 'Horror',
  thriller: 'Thriller',
  romance: 'Romance',
  drama: 'Drama',
  action: 'Action',
  fantasy: 'Fantasy',
  animation: 'Animation',
};

const unique = <T>(values: T[]): T[] => [...new Set(values)];

const numberWords: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
};

const constraintsFrom = (query: string): Record<string, unknown> => {
  const constraints: Record<string, unknown> = {};
  const genres = Object.entries(genreAliases)
    .filter(([alias]) =>
      new RegExp(`\\b${alias.replace(/[-\s]/g, '[-\\s]?')}\\b`, 'i').test(query))
    .map(([, genre]) => genre);
  if (genres.length) constraints.genre = unique(genres);
  const count = query.match(
    /\b(?:top|best)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty)\b/i,
  )?.[1]?.toLowerCase();
  if (count) constraints.count = /^\d+$/.test(count)
    ? Number(count) : numberWords[count];
  const after = query.match(/\bafter\s+(\d{4})\b/i)?.[1];
  const before = query.match(/\bbefore\s+(\d{4})\b/i)?.[1];
  const exactYear = !after && !before ? query.match(/\b(?:from|in)\s+(\d{4})\b/i)?.[1] : null;
  if (exactYear) constraints.year = Number(exactYear);
  else if (after || before)
    constraints.year = {
      ...(after ? { gte: Number(after) + 1 } : {}),
      ...(before ? { lte: Number(before) - 1 } : {}),
    };
  const runtime = query.match(/\bunder\s+(\d+)\s*(hours?|hrs?|minutes?|mins?)\b/i);
  const runtimeWords = query.match(
    /\bunder\s+(one|two|three)\s*(hours?|hrs?)\b/i,
  );
  if (runtime || runtimeWords) {
    const amount = runtime
      ? Number(runtime[1])
      : ({ one: 1, two: 2, three: 3 } as const)[
        (runtimeWords?.[1]?.toLocaleLowerCase() ?? 'two') as 'one' | 'two' | 'three'
      ];
    const unit = runtime?.[2] ?? runtimeWords?.[2] ?? '';
    constraints.runtime = {
      lt: /hour|hr/i.test(unit) ? amount * 60 : amount,
    };
  }
  if (/\bhappy\s+ending\b/i.test(query)) constraints.ending = 'HAPPY';
  if (/\bfamily[\s-]+friendly\b/i.test(query)) constraints.audience = 'FAMILY';
  if (/\bOscar[\s-]+winning\b/i.test(query)) constraints.award = 'OSCAR';
  if (/\b(?:how\s+many|count)\b/i.test(query)) constraints.aggregate = 'COUNT';
  const sort = query.match(/\bsort\b.*\bby\s+(release\s+date|runtime|title|rating)\b/i)?.[1];
  if (sort) constraints.sort = sort.toLocaleUpperCase().replace(/\s+/g, '_');
  if (/\bwithout\s+spoilers?\b|\bno\s+spoilers?\b/i.test(query))
    constraints.excludeSpoilers = true;
  if (/\b(?:compare|versus|vs\.?)\b.*\b(?:recommend|choose|pick)\b/i.test(query))
    constraints.followUpAction = 'RECOMMEND';
  if (/\b(?:list|show|find)\b.*\b(?:then|and)\s+explain\b/i.test(query))
    constraints.followUpAction = 'EXPLAIN';
  if (/\b(?:count|how many)\b.*\b(?:then|and)\s+rank\b/i.test(query))
    constraints.followUpAction = 'RANK';
  if (/\b(?:the\s+)?sequel\b/i.test(query)) constraints.relationship = 'SEQUEL';
  if (/\b(?:the\s+)?prequel\b/i.test(query)) constraints.relationship = 'PREQUEL';
  const director = query.match(/\b(?:directed\s+by|director)\s+([A-Z][\w'’-]*(?:\s+[A-Z][\w'’-]*){0,3})/)?.[1];
  if (director) constraints.director = director;
  const actor = query.match(/\b(?:starring|actor)\s+([A-Z][\w'’-]*(?:\s+[A-Z][\w'’-]*){0,3})/)?.[1];
  if (actor) constraints.actor = actor;

  return constraints;
};

const taskFrom = (
  query: string,
  properties: PropertyType[],
): SemanticTask => {
  if (/^\s*(?:hi|hello|hey|thanks|thank you|goodbye|bye)\b/i.test(query))
    return 'GENERAL_CHAT';
  if (/^\s*(?:help|capabilities|version|how does this app work)\b/i.test(query))
    return 'META';
  if (/\b(?:compare|versus|vs\.?|better than|which .*better)\b/i.test(query))
    return 'COMPARISON';
  if (properties.includes('CHARACTER')) return 'CHARACTER_LOOKUP';
  if (properties.includes('ENDING') && !/\bhappy\s+ending\b/i.test(query))
    return 'ENDING';
  if (properties.includes('PLOT')) return 'PLOT';
  if (properties.includes('BOX_OFFICE')) return 'BOX_OFFICE';
  if (properties.includes('CAST')) return 'CAST_LOOKUP';
  if (properties.includes('DIRECTOR')) return 'DIRECTOR_LOOKUP';
  if (properties.includes('TRIVIA')) return 'TRIVIA';
  if (properties.includes('TIMELINE')) return 'TIMELINE';
  if (/\b(?:rank|best\s+to\s+worst)\b/i.test(query)) return 'RANKING';
  if (/^\s*sort\b/i.test(query)) return 'DISCOVERY';
  if (/\b(?:movies?|films?)\s+(?:like|similar\s+to)\b/i.test(query))
    return 'SIMILAR_MOVIES';
  if (/\b(?:recommend|suggest|what should i watch|which .*watch first|best|top)\b/i.test(query))
    return constraintsFrom(query).count
      ? 'LIST_RECOMMENDATION' : 'RECOMMENDATION';
  if (/^\s*(?:analyze|analyse)\b/i.test(query)) return 'ANALYSIS';
  if (/^\s*why\b/i.test(query)) return 'WHY_QUESTION';
  if (/^\s*how\b/i.test(query) && !/\bhow\s+(?:long|many)\b/i.test(query))
    return 'HOW_QUESTION';
  if (/^\s*explain\b/i.test(query)) return 'EXPLANATION';
  if (/^\s*(?:give|tell|provide)?\s*(?:me\s+)?(?:a\s+)?(?:detailed\s+)?(?:summary|overview|synopsis)\b/i.test(query)
    || /^\s*summarize\b/i.test(query)) return 'SUMMARY';
  if (/\b(?:tell|give|show)\s+me\s+(?:some\s+)?facts?\b/i.test(query)
    || properties.length > 1) return 'FACT_COLLECTION';
  if (/\btrivia|fun facts?\b/i.test(query)) return 'TRIVIA';
  if (/\btimeline|chronolog/i.test(query)) return 'TIMELINE';
  if (/\bthemes?\b/i.test(query)) return 'THEMES';
  if (/\bending\b/i.test(query) && !/\bhappy\s+ending\b/i.test(query)) return 'ENDING';
  if (/\bplot\b/i.test(query)) return 'PLOT';
  if (properties.some((property) => ['WRITER', 'CREW', 'MUSIC'].includes(property)))
    return 'CREW_LOOKUP';
  if (properties.includes('AWARDS')) return 'AWARDS';
  if (properties.includes('BOX_OFFICE')) return 'BOX_OFFICE';
  if (properties.includes('BUDGET')) return 'BUDGET';
  if (/\b(?:movies?|films?)\b.*\b(?:with|from|after|before|under|like|similar)\b/i.test(query))
    return 'DISCOVERY';
  if (/\b(?:find|search)\b/i.test(query)) return 'SEARCH';
  if (/^\s*(?:list|show)\b.*\b(?:movies?|films?)\b/i.test(query))
    return 'DISCOVERY';
  if (!properties.length && /\b(?:movies?|films?)\s*[!?.]*$/i.test(query))
    return 'DISCOVERY';
  if (Object.keys(constraintsFrom(query)).length) return 'FILTER';
  if (/\b(?:think|opinion|worth watching)\b/i.test(query)) return 'OPINION';
  if (properties.length) return 'FACT_LOOKUP';
  if (!query.trim()) return 'CLARIFICATION';

  return 'FACT_LOOKUP';
};

const noOpTracer: ReasoningTracer = {
  startSpan: () => ({
    setAttribute: () => undefined,
    recordException: () => undefined,
    end: () => undefined,
  }),
};

export class SemanticIntentEngine {
  static understand(
    value: SemanticIntentInput,
    dependencies: { tracer?: ReasoningTracer } = {},
  ): SemanticIntent {
    const input = semanticIntentInputSchema.parse(value);
    const startedAt = performance.now();
    const span = (dependencies.tracer ?? noOpTracer)
      .startSpan('moviechat.semantic_intent.understand');
    const linkedEntities = input.linkedEntities.length
      ? input.linkedEntities
      : (input.extractedEntities ?? []).map((entity) => ({
        id: `compat:${entity.type.toLocaleLowerCase()}:${entity.normalizedValue
          .toLocaleLowerCase().replace(/\s+/g, '-')}`,
        type: entity.type,
        title: entity.normalizedValue,
        aliases: [],
        confidence: entity.confidence,
      }));
    let properties = unique(propertyPatterns
      .filter(([pattern]) => pattern.test(input.resolvedQuery))
      .map(([, property]) => property));
    let task = taskFrom(input.resolvedQuery, properties);
    if (/\b(?:filmography|movies?|films?)\b/i.test(input.resolvedQuery)
      && linkedEntities.some(({ type }) =>
        ['PERSON', 'ACTOR', 'DIRECTOR', 'WRITER', 'COMPOSER', 'PRODUCER']
          .includes(type))
      && ![
        'COMPARISON', 'RECOMMENDATION', 'LIST_RECOMMENDATION', 'RANKING',
      ].includes(task)) {
      task = 'FILMOGRAPHY';
      properties = unique([...properties, 'FILMOGRAPHY']);
    }
    const constraints = constraintsFrom(input.resolvedQuery);
    for (const entity of linkedEntities) {
      if (entity.type === 'DIRECTOR' && !constraints.director)
        constraints.director = entity.title;
      if (entity.type === 'ACTOR' && !constraints.actor)
        constraints.actor = entity.title;
    }
    const conceptualTask = [
      'SUMMARY', 'PLOT', 'ENDING', 'THEMES', 'EXPLANATION',
      'WHY_QUESTION', 'HOW_QUESTION', 'ANALYSIS',
    ]
      .includes(task);
    const section = conceptualTask
      ? sectionPatterns.find(([pattern]) =>
        pattern.test(input.resolvedQuery))?.[1] ?? null
      : null;
    const result = semanticIntentSchema.parse({
      task,
      properties,
      section,
      constraints,
      relationships: input.linkedRelationships,
      confidence: task === 'CLARIFICATION' ? 0.35
        : linkedEntities.length || [
          'GENERAL_CHAT', 'META', 'RECOMMENDATION', 'DISCOVERY',
        ].includes(task) ? 0.96 : 0.82,
    });
    span.setAttribute('semantic.task', result.task);
    span.setAttribute('semantic.property_count', result.properties.length);
    span.setAttribute('semantic.confidence', result.confidence);
    span.end();
    logger.info({
      originalQuery: input.originalQuery,
      resolvedQuery: input.resolvedQuery,
      task: result.task,
      properties: result.properties,
      section: result.section,
      constraints: result.constraints,
      relationships: result.relationships,
      confidence: result.confidence,
      latencyMs: Math.round(performance.now() - startedAt),
    }, 'Semantic intent classified');

    return result;
  }

  /**
   * @deprecated Compatibility adapter. Production uses the independent
   * resolver, extractor, semantic engine, and IR compiler stages directly.
   */
  static analyze(query: string, state?: ConversationState) {
    const context = ContextEntityResolutionEngine.resolve(
      query,
      state ?? {
        activeEntities: [],
        activeMovie: null,
        answerPreferences: {
          answerLength: 'MEDIUM',
          spoilerPreference: 'ASKED_ONLY',
          recommendationStyle: 'BALANCED',
          preferredGenres: [],
          explanationDepth: 'STANDARD',
        },
        activeFranchise: null,
        activePeople: [],
        activeGenre: null,
        activeTopic: 'GENERAL',
        lastEvidenceSections: [],
        lastRecommendation: [],
        lastAssistantMovies: [],
        lastComparedMovies: [],
        lastQueryPlan: null,
        semanticHistory: [],
        turnIndex: 0,
        lastRecommendationTurn: null,
        lastComparisonTurn: null,
        pendingClarification: null,
      },
    );
    if (context.dependency === 'CLARIFICATION')
      return MovieQueryIRCompiler.compile({
        originalQuery: query,
        resolvedQuery: query.trim(),
        contextResolution: context,
        linkedEntities: [],
        semanticIntent: {
          task: 'CLARIFICATION',
          properties: [],
          section: null,
          constraints: {},
          relationships: [],
          confidence: context.confidence,
        },
      });
    const extraction = EntityExtractionEngine.extract({
      originalQuery: query,
      resolvedQuery: context.rewrittenQuery,
      resolvedContextEntities: context.resolvedEntities,
      conversationContext: context.activeContext,
    });
    const linkedEntities = extraction.entities.map((entity) => ({
      id: `compat:${entity.type.toLocaleLowerCase()}:${entity.normalizedValue
        .toLocaleLowerCase().replace(/\s+/g, '-')}`,
      type: entity.type,
      title: entity.normalizedValue,
      aliases: entity.value === entity.normalizedValue ? [] : [entity.value],
      confidence: entity.confidence,
    }));
    const linkedRelationships: MovieQueryRelationship[] =
      linkedEntities.flatMap((entity) => {
      const relation = entity.type === 'DIRECTOR' ? 'directed_by' as const
        : entity.type === 'ACTOR' ? 'stars' as const
          : entity.type === 'CHARACTER' ? 'portrayed_by' as const
          : entity.type === 'GENRE' ? 'belongs_to_genre' as const
            : entity.type === 'FRANCHISE' ? 'part_of_franchise' as const
              : null;

      return relation ? [{
        subject: 'MOVIE',
        relation,
        object: entity.id,
        confidence: entity.confidence,
      }] : [];
    });
    const anchor = linkedEntities.find(({ type }) => type === 'MOVIE');
    if (anchor && /\bsequel\s+to\b/i.test(context.rewrittenQuery))
      linkedRelationships.push({
        subject: 'MOVIE',
        relation: 'sequel_of',
        object: anchor.id,
        confidence: 0.98,
      });
    if (anchor && /\bprequel\s+to\b/i.test(context.rewrittenQuery))
      linkedRelationships.push({
        subject: 'MOVIE',
        relation: 'prequel_of',
        object: anchor.id,
        confidence: 0.98,
      });
    const semanticIntent = SemanticIntentEngine.understand({
      originalQuery: query,
      resolvedQuery: context.rewrittenQuery,
      conversationContext: context.activeContext,
      linkedEntities,
      linkedRelationships,
    });

    return MovieQueryIRCompiler.compile({
      originalQuery: query,
      resolvedQuery: context.rewrittenQuery,
      contextResolution: context,
      linkedEntities,
      semanticIntent,
    });
  }
}
