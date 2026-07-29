import {
  entityLinkingInputSchema,
  entityLinkingResultSchema,
  type EntityLinkingInput,
  type EntityLinkingResult,
  type LinkedEntity,
  type MovieQueryEntity,
  type MovieQueryRelationship,
} from '@/interfaces/query-understanding';
import type { EntityResolutionResult } from '@/interfaces/entity-resolution';
import { logger } from '@/logger';
import { EntityResolverService } from '@/services/entity-resolution';
import type { ReasoningTracer } from './reasoning-planner.service.js';
import { EntityAliasDictionary } from './entity-alias-dictionary.service.js';

export interface MovieEntityLinker {
  resolve(title: string): Promise<EntityResolutionResult>;
}

const defaultMovieLinker: MovieEntityLinker = {
  resolve: (title) => EntityResolverService.resolve(title),
};

const noOpTracer: ReasoningTracer = {
  startSpan: () => ({
    setAttribute: () => undefined,
    recordException: () => undefined,
    end: () => undefined,
  }),
};

const canonicalAliases: Record<string, {
  type: LinkedEntity['type'];
  title: string;
  aliases: string[];
}> = {
  lotr: {
    type: 'FRANCHISE',
    title: 'The Lord of the Rings',
    aliases: ['LOTR', 'Lord of the Rings'],
  },
  'the lord of the rings franchise': {
    type: 'FRANCHISE',
    title: 'The Lord of the Rings',
    aliases: ['LOTR', 'Lord of the Rings'],
  },
  tdk: {
    type: 'MOVIE',
    title: 'The Dark Knight',
    aliases: ['TDK'],
  },
  'the dark knight': {
    type: 'MOVIE',
    title: 'The Dark Knight',
    aliases: ['TDK'],
  },
  mi: {
    type: 'FRANCHISE',
    title: 'Mission: Impossible',
    aliases: ['MI', 'Mission Impossible'],
  },
  'mission impossible fallout': {
    type: 'MOVIE',
    title: 'Mission: Impossible – Fallout',
    aliases: ['Mission Impossible Fallout', 'MI Fallout'],
  },
  'spider man 2': {
    type: 'MOVIE',
    title: 'Spider-Man 2',
    aliases: ['Spider Man 2'],
  },
  endgame: {
    type: 'MOVIE',
    title: 'Avengers: Endgame',
    aliases: ['Endgame', 'Avengers Endgame'],
  },
  marvel: {
    type: 'FRANCHISE',
    title: 'Marvel Cinematic Universe',
    aliases: ['Marvel', 'MCU'],
  },
  pixar: {
    type: 'STUDIO',
    title: 'Pixar Animation Studios',
    aliases: ['Pixar'],
  },
  nolan: {
    type: 'DIRECTOR',
    title: 'Christopher Nolan',
    aliases: ['Nolan'],
  },
};

const normalizedKey = (value: string): string =>
  value.toLocaleLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');

const stableId = (type: LinkedEntity['type'], title: string): string =>
  `domain:${type.toLocaleLowerCase()}:${normalizedKey(title).replace(/\s+/g, '-')}`;
const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const metadataFromMovie = (movie: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(movie).filter(([, value]) => value !== undefined));

const linkedFallback = (entity: MovieQueryEntity): LinkedEntity => {
  const dictionary = EntityAliasDictionary.match(entity.value)
    ?? EntityAliasDictionary.match(entity.normalizedValue);
  const alias = canonicalAliases[normalizedKey(entity.normalizedValue)];
  const title = dictionary?.canonical ?? alias?.title ?? entity.normalizedValue;
  const type = dictionary?.type ?? alias?.type ?? entity.type;
  const matchingRule = dictionary?.matchingRule
    ?? (alias ? 'ALIAS' : 'NORMALIZED_FALLBACK');

  return {
    id: stableId(type, title),
    type,
    title,
    aliases: [...new Set([
      entity.value,
      entity.normalizedValue,
      ...(dictionary ? [dictionary.matchedAlias] : []),
      ...(alias?.aliases ?? []),
    ])].filter((value) => value !== title),
    confidence: dictionary
      ? Math.min(entity.confidence, dictionary.confidence)
      : alias ? Math.max(entity.confidence, 0.98) : entity.confidence * 0.9,
    metadata: {
      linkedBy: matchingRule,
      ...(dictionary ? {
        matchedAlias: dictionary.matchedAlias,
        normalizedText: dictionary.normalizedText,
      } : {}),
    },
  };
};

const linkMovie = async (
  entity: MovieQueryEntity,
  linker: MovieEntityLinker,
): Promise<LinkedEntity> => {
  try {
    const resolution = await linker.resolve(entity.normalizedValue);
    if (resolution.resolved) {
      const aliases = Array.isArray(resolution.movie.aliases)
        ? resolution.movie.aliases.filter(
          (alias): alias is string => typeof alias === 'string',
        ) : [];

      return {
        id: resolution.movieId,
        type: 'MOVIE',
        title: resolution.title,
        aliases: [...new Set([entity.value, entity.normalizedValue, ...aliases])]
          .filter((value) => value !== resolution.title),
        confidence: Math.min(entity.confidence, resolution.confidence),
        metadata: {
          ...metadataFromMovie(resolution.movie),
          linkingStrategy: resolution.strategy,
        },
      };
    }
  } catch (error) {
    logger.warn({
      error,
      entity: entity.normalizedValue,
    }, 'Catalog entity linking failed; using deterministic canonical fallback');
  }

  return linkedFallback(entity);
};

const relationshipFor = (
  query: string,
  entities: LinkedEntity[],
): MovieQueryRelationship[] => {
  const relationships: MovieQueryRelationship[] = [];
  const movieAfter = entities.find(({ type, title }) =>
    type === 'MOVIE' && new RegExp(
      `\\bafter\\s+(?:${escapeRegExp(title)}|${escapeRegExp(
        title.split(': ').at(-1) ?? title,
      )})\\b`,
      'i',
    ).test(query));
  const movieBefore = entities.find(({ type, title }) =>
    type === 'MOVIE' && new RegExp(
      `\\bbefore\\s+(?:${escapeRegExp(title)}|${escapeRegExp(
        title.split(': ').at(-1) ?? title,
      )})\\b`,
      'i',
    ).test(query));
  const anchor = entities.find(({ type }) => type === 'MOVIE');

  if (/\b(?:movies?|films?)\s+(?:like|similar\s+to)\b/i.test(query) && anchor)
    relationships.push({
      subject: 'MOVIE',
      relation: 'similar_to',
      object: anchor.id,
      confidence: 0.99,
    });
  for (const entity of entities) {
    const relation = entity.type === 'DIRECTOR' ? 'directed_by'
          : entity.type === 'ACTOR' ? 'stars'
            : entity.type === 'CHARACTER' ? 'portrayed_by'
        : entity.type === 'WRITER' ? 'written_by'
          : entity.type === 'PRODUCER' ? 'produced_by'
            : entity.type === 'COMPOSER' ? 'composed_by'
              : entity.type === 'STUDIO' || entity.type === 'PRODUCTION_COMPANY'
                ? 'produced_by'
                : entity.type === 'FRANCHISE' ? 'part_of_franchise' : null;
    if (relation)
      relationships.push({
        subject: 'MOVIE',
        relation,
        object: entity.id,
        confidence: entity.confidence,
      });
  }
  if (anchor && /\bsequel\s+to\b/i.test(query))
    relationships.push({
      subject: 'MOVIE',
      relation: 'sequel_of',
      object: anchor.id,
      confidence: 0.98,
    });
  if (anchor && /\bprequel\s+to\b/i.test(query))
    relationships.push({
      subject: 'MOVIE',
      relation: 'prequel_of',
      object: anchor.id,
      confidence: 0.98,
    });
  if (movieAfter)
    relationships.push({
      subject: 'MOVIE',
      relation: 'after',
      object: movieAfter.id,
      confidence: 0.98,
    });
  if (movieBefore)
    relationships.push({
      subject: 'MOVIE',
      relation: 'before',
      object: movieBefore.id,
      confidence: 0.98,
    });

  return relationships;
};

export class EntityLinkingService {
  static async link(
    value: EntityLinkingInput,
    dependencies: {
      movieLinker?: MovieEntityLinker;
      tracer?: ReasoningTracer;
    } = {},
  ): Promise<EntityLinkingResult> {
    const input = entityLinkingInputSchema.parse(value);
    const startedAt = performance.now();
    const span = (dependencies.tracer ?? noOpTracer)
      .startSpan('moviechat.entity_linking.link');
    const linker = dependencies.movieLinker ?? defaultMovieLinker;
    const entities: LinkedEntity[] = [];

    for (const entity of input.extractedEntities) {
      const contextual = input.conversationContext.currentLinkedEntities
        ?.find((linked) =>
          linked.title.toLocaleLowerCase() === entity.normalizedValue.toLocaleLowerCase()
          || linked.aliases.some((alias) =>
            alias.toLocaleLowerCase() === entity.normalizedValue.toLocaleLowerCase()));
      const alias = EntityAliasDictionary.match(entity.value)
        ?? EntityAliasDictionary.match(entity.normalizedValue);
      let linked: LinkedEntity;
      if (entity.type === 'MOVIE') {
        const canonicalEntity = alias
          ? { ...entity, normalizedValue: alias.canonical }
          : entity;
        linked = dependencies.movieLinker || process.env.NODE_ENV !== 'test'
          ? await linkMovie(canonicalEntity, linker)
          : linkedFallback(canonicalEntity);
        if (alias)
          linked = {
            ...linked,
            aliases: [...new Set([...linked.aliases, entity.value, alias.matchedAlias])],
            confidence: Math.min(linked.confidence, alias.confidence),
            metadata: {
              ...linked.metadata,
              linkedBy: alias.matchingRule,
              matchedAlias: alias.matchedAlias,
            },
          };
      } else {
        linked = linkedFallback(entity);
      }
      if (contextual && linked.id.startsWith('domain:')) linked = contextual;
      entities.push(linked);
    }

    const relationships = relationshipFor(input.resolvedQuery, entities);
    const result = entityLinkingResultSchema.parse({
      entities,
      relationships,
      confidence: entities.length
        ? Math.min(...entities.map(({ confidence }) => confidence))
        : 0.95,
    });
    span.setAttribute('linking.entity_count', result.entities.length);
    span.setAttribute('linking.relationship_count', result.relationships.length);
    span.setAttribute('linking.confidence', result.confidence);
    span.end();
    logger.info({
      originalQuery: input.originalQuery,
      resolved: result.entities.map(({ id, type, title, confidence }) => ({
        id,
        type,
        title,
        confidence,
      })),
      relationships: result.relationships,
      aliasMatches: result.entities.filter(({ metadata }) =>
        metadata?.linkedBy === 'ALIAS').length,
      fuzzyMatches: result.entities.filter(({ metadata }) =>
        metadata?.linkedBy === 'FUZZY').length,
      conversationReuse: result.entities.filter(({ id }) =>
        input.conversationContext.currentLinkedEntities?.some((item) =>
          item.id === id)).length,
      latencyMs: Math.round(performance.now() - startedAt),
    }, 'Entities linked and relationships resolved');

    return result;
  }
}
