import { z } from 'zod';
import {
  contextResolutionSchema,
  linkedEntitySchema,
  movieQueryEntitySchema,
  movieQueryIrSchema,
  semanticIntentSchema,
  type MovieQueryIR,
  type MovieQueryTask,
} from '@/interfaces/query-understanding';
import { logger } from '@/logger';
import type { ReasoningTracer } from './reasoning-planner.service.js';

export const movieQueryIrCompilerInputSchema = z.object({
  originalQuery: z.string(),
  resolvedQuery: z.string(),
  contextResolution: contextResolutionSchema,
  linkedEntities: z.array(linkedEntitySchema).optional(),
  extractedEntities: z.array(movieQueryEntitySchema).optional(),
  semanticIntent: semanticIntentSchema,
}).strict();

export type MovieQueryIRCompilerInput = z.infer<
  typeof movieQueryIrCompilerInputSchema
>;

const noOpTracer: ReasoningTracer = {
  startSpan: () => ({
    setAttribute: () => undefined,
    recordException: () => undefined,
    end: () => undefined,
  }),
};

const taskFor = (
  task: MovieQueryIRCompilerInput['semanticIntent']['task'],
): MovieQueryTask => {
  const mapping: Record<typeof task, MovieQueryTask> = {
    SUMMARY: 'SUMMARY',
    PLOT: 'SECTION_QUERY',
    ENDING: 'SECTION_QUERY',
    THEMES: 'SECTION_QUERY',
    FACT_LOOKUP: 'MOVIE_FACT',
    FACT_COLLECTION: 'MOVIE_FACT',
    CAST_LOOKUP: 'PROPERTY_LOOKUP',
    DIRECTOR_LOOKUP: 'PROPERTY_LOOKUP',
    CHARACTER_LOOKUP: 'PROPERTY_LOOKUP',
    FILMOGRAPHY: 'DISCOVERY',
    CREW_LOOKUP: 'PROPERTY_LOOKUP',
    AWARDS: 'PROPERTY_LOOKUP',
    BOX_OFFICE: 'PROPERTY_LOOKUP',
    BUDGET: 'PROPERTY_LOOKUP',
    TRIVIA: 'SECTION_QUERY',
    TIMELINE: 'EXPLANATION',
    RECOMMENDATION: 'RECOMMENDATION',
    LIST_RECOMMENDATION: 'LIST_RECOMMENDATION',
    SIMILAR_MOVIES: 'SIMILAR_MOVIES',
    RANKING: 'RANKING',
    DISCOVERY: 'DISCOVERY',
    COMPARISON: 'COMPARISON',
    SEARCH: 'DISCOVERY',
    FILTER: 'DISCOVERY',
    GENERAL_CHAT: 'GENERAL_CHAT',
    META: 'GENERAL_CHAT',
    EXPLANATION: 'EXPLANATION',
    WHY_QUESTION: 'WHY_QUESTION',
    HOW_QUESTION: 'HOW_QUESTION',
    ANALYSIS: 'ANALYSIS',
    OPINION: 'OPINION',
    CLARIFICATION: 'CLARIFICATION',
  };

  return mapping[task];
};

const sectionForProperty: Record<string, string> = {
  BUDGET: 'budget',
  BOX_OFFICE: 'box office',
  RUNTIME: 'runtime',
  RELEASE_DATE: 'release',
  DIRECTOR: 'director',
  CAST: 'cast',
  MUSIC: 'soundtrack',
  AWARDS: 'awards',
  PLOT: 'plot',
  ENDING: 'ending',
  RECEPTION: 'reception',
  FILMING: 'filming',
  PRODUCTION: 'production',
  MARKETING: 'marketing',
  LEGACY: 'legacy',
  RATING: 'ratings',
  CHARACTER: 'characters',
  FILMOGRAPHY: 'cast',
};

export class MovieQueryIRCompiler {
  static compile(
    value: MovieQueryIRCompilerInput,
    dependencies: { tracer?: ReasoningTracer } = {},
  ): MovieQueryIR {
    const input = movieQueryIrCompilerInputSchema.parse(value);
    const startedAt = performance.now();
    const span = (dependencies.tracer ?? noOpTracer)
      .startSpan('moviechat.movie_query_ir.compile');
    const linkedEntities = input.linkedEntities
      ?? (input.extractedEntities ?? []).map((entity) => ({
        id: entity.resolvedId
          ?? `compat:${entity.type.toLocaleLowerCase()}:${entity.normalizedValue
            .toLocaleLowerCase().replace(/\s+/g, '-')}`,
        type: entity.type,
        title: entity.normalizedValue,
        aliases: entity.value === entity.normalizedValue ? [] : [entity.value],
        confidence: entity.confidence,
      }));
    const entities = linkedEntities.map((entity) => ({
      type: entity.type,
      value: entity.title,
      normalizedValue: entity.title,
      confidence: entity.confidence,
      resolvedId: entity.id,
    }));
    const movieEntities = entities.filter(({ type }) =>
      type === 'MOVIE');
    const primaryEntity = movieEntities[0]
      ?? (['FACT_LOOKUP', 'CHARACTER_LOOKUP', 'FILMOGRAPHY']
        .includes(input.semanticIntent.task)
        ? entities[0] ?? null : null);
    const explicitContextOverride = input.contextResolution.dependency === 'INDEPENDENT'
      && primaryEntity
      && [
        ...input.contextResolution.activeContext.currentRecommendationList,
        ...input.contextResolution.activeContext.currentComparison,
      ].some((entity) =>
        entity.toLocaleLowerCase() === primaryEntity.normalizedValue.toLocaleLowerCase());
    const dependency = explicitContextOverride
      ? 'REFERENCE_OVERRIDE'
      : input.contextResolution.dependency === 'INDEPENDENT'
      && input.contextResolution.activeContext.currentMovie
      && primaryEntity
      && primaryEntity.normalizedValue.toLocaleLowerCase()
        !== input.contextResolution.activeContext.currentMovie.toLocaleLowerCase()
      ? 'TOPIC_SHIFT'
      : input.contextResolution.resolvedEntities.length
        && entities.some((entity) =>
          !input.contextResolution.resolvedEntities.some((resolved) =>
            resolved.toLocaleLowerCase() === entity.normalizedValue.toLocaleLowerCase()))
        ? 'REFERENCE_OVERRIDE'
        : input.contextResolution.dependency;
    const task = dependency === 'CLARIFICATION'
      ? 'CLARIFICATION'
      : taskFor(input.semanticIntent.task);
    const ir = movieQueryIrSchema.parse({
      task,
      primaryEntity: task === 'CLARIFICATION' ? null : primaryEntity,
      secondaryEntities: task === 'CLARIFICATION'
        ? []
        : entities.filter((entity) => entity !== primaryEntity),
      property: input.semanticIntent.properties[0] ?? null,
      properties: input.semanticIntent.properties,
      section: input.semanticIntent.section
        ? input.semanticIntent.section.toLocaleLowerCase().replaceAll('_', ' ')
        ?? (input.semanticIntent.properties.length === 1
          ? sectionForProperty[input.semanticIntent.properties[0] ?? ''] ?? null
          : null)
        : (input.semanticIntent.properties.length === 1
          ? sectionForProperty[input.semanticIntent.properties[0] ?? ''] ?? null
          : null),
      constraints: input.semanticIntent.constraints,
      relationships: input.semanticIntent.relationships,
      conversation: {
        dependency,
        resolvedReferences: input.contextResolution.resolvedEntities,
      },
      confidence: Math.min(
        input.semanticIntent.confidence,
        input.contextResolution.confidence,
        ...entities.map(({ confidence }) => confidence),
      ),
      originalQuery: input.originalQuery,
      normalizedQuery: input.resolvedQuery,
      linkedEntities,
      anchorMovie: [
        'SIMILAR_MOVIES', 'DISCOVERY', 'RECOMMENDATION', 'LIST_RECOMMENDATION',
      ].includes(task)
        ? (() => {
          const anchor = linkedEntities.find(({ type }) => type === 'MOVIE');

          return anchor ? { id: anchor.id, title: anchor.title } : null;
        })()
        : null,
    });
    span.setAttribute('ir.task', ir.task);
    span.setAttribute('ir.entity_count', linkedEntities.length);
    span.setAttribute('ir.property_count', input.semanticIntent.properties.length);
    span.end();
    logger.info({
      originalQuery: input.originalQuery,
      generatedMovieQueryIr: ir,
      latencyMs: Math.round(performance.now() - startedAt),
    }, 'MovieQueryIR compiled');

    return ir;
  }
}
