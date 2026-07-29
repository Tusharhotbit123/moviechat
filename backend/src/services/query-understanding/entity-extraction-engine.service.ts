import {
  entityExtractionInputSchema,
  entityExtractionResultSchema,
  type EntityExtractionInput,
  type EntityExtractionResult,
  type ExtractedEntity,
} from '@/interfaces/query-understanding';
import { logger } from '@/logger';
import type { ReasoningTracer } from './reasoning-planner.service.js';
import {
  EntityAliasDictionary,
  normalizeEntityText,
  type AliasMatch,
} from './entity-alias-dictionary.service.js';

const commandPrefix = /^(?:give|tell|show|find|list|recommend|suggest|compare|explain|summarize|analyse|analyze|describe|what|who|where|when|why|how|which|would|could|please|before|after)\s+(?:me\s+)?/i;
const invalidEntity = /^(?:i|the|a|an|it|its|they|them|their|this|that|these|those|who|what|where|when|why|how|which|would|could|compare|recommend|suggest|count|rank|sort|list|show|find|analyze|analyse|explain|movie|movies|film|films|facts?|summary|plot|ending|themes?|budget|awards?|runtime|cast|director|crew|box office|happy ending|something|anything)$/i;
const arbitraryPhrase = /\b(?:what|how|many|did|does|was|were|tell|give|recommend|watch|with a|about the|best|top|good)\b/i;

const genreAliases: Record<string, string> = {
  'sci fi': 'Science Fiction',
  'sci-fi': 'Science Fiction',
  'science fiction': 'Science Fiction',
  comedy: 'Comedy',
  horror: 'Horror',
  thriller: 'Thriller',
  romance: 'Romance',
  romantic: 'Romance',
  drama: 'Drama',
  action: 'Action',
  fantasy: 'Fantasy',
  animation: 'Animation',
  documentary: 'Documentary',
};

const canonicalEntityAliases: Array<[
  RegExp,
  string,
  ExtractedEntity['type'],
]> = [
  [/\b(?:LOTR|Lord of the Rings)(?:\s+(?:series|franchise|trilogy))?\b/i, 'The Lord of the Rings', 'FRANCHISE'],
  [/\bHarry Potter\s+(?:series|franchise)\b/i, 'Harry Potter Franchise', 'FRANCHISE'],
  [/\bBatman\s+trilogy\b/i, 'The Dark Knight Trilogy', 'FRANCHISE'],
  [/\b(?:MCU|Marvel)\b/i, 'Marvel', 'FRANCHISE'],
  [/\bPixar\b/i, 'Pixar', 'STUDIO'],
  [/\bTDK\b/i, 'TDK', 'MOVIE'],
  [/\bMI\b(?!\s+Fallout)/i, 'MI', 'FRANCHISE'],
];

const noOpTracer: ReasoningTracer = {
  startSpan: () => ({
    setAttribute: () => undefined,
    recordException: () => undefined,
    end: () => undefined,
  }),
};

const titleCase = (value: string): string =>
  value.split(/\s+/).map((word, index) =>
    index > 0 && /^(?:and|of|the|a|an|in|on|to|for)$/i.test(word)
      ? word.toLocaleLowerCase()
      : `${word.charAt(0).toLocaleUpperCase()}${word.slice(1)}`).join(' ');

const cleanCandidate = (value: string): string =>
  value.replace(commandPrefix, '')
    .replace(/['’]s$/i, '')
    .replace(/[?!.,;:]+$/g, '')
    .trim();

const validCandidate = (value: string): boolean => {
  const words = value.split(/\s+/);

  return Boolean(value)
    && words.length <= 9
    && !invalidEntity.test(value)
    && !arbitraryPhrase.test(value);
};

const typeFor = (
  value: string,
  query: string,
): ExtractedEntity['type'] => {
  if (Object.values(genreAliases).some((genre) =>
    genre.toLocaleLowerCase() === value.toLocaleLowerCase())) return 'GENRE';
  if (/franchise|trilogy|cinematic universe/i.test(value)) return 'FRANCHISE';
  if (new RegExp(`\\b(?:directed by|director)\\s+${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(query))
    return 'DIRECTOR';
  if (new RegExp(`\\b(?:starring|actor)\\s+${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(query))
    return 'ACTOR';
  if (new RegExp(`\\b(?:written by|writer)\\s+${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(query))
    return 'WRITER';
  if (new RegExp(`\\b(?:composed by|composer)\\s+${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(query))
    return 'COMPOSER';

  return 'MOVIE';
};

export class EntityExtractionEngine {
  static extract(
    value: EntityExtractionInput,
    dependencies: { tracer?: ReasoningTracer } = {},
  ): EntityExtractionResult {
    const input = entityExtractionInputSchema.parse(value);
    const startedAt = performance.now();
    const span = (dependencies.tracer ?? noOpTracer)
      .startSpan('moviechat.entity_extraction.extract');
    const candidates: Array<{
      value: string;
      normalized?: string;
      confidence: number;
      type?: ExtractedEntity['type'];
      aliasMatch?: AliasMatch;
      matchingRule?: 'CAPITALIZED_PHRASE' | 'CONVERSATION_CONTEXT';
    }> = [];
    const coveredMentions = new Set<string>();

    const normalizedQuery = EntityAliasDictionary.normalizeQuery(input.resolvedQuery);
    for (const match of normalizedQuery.matchAll(/["“]([^"”]{1,120})["”]/g))
      candidates.push({ value: match[1] ?? '', confidence: 0.99 });
    for (const aliasMatch of EntityAliasDictionary.findInQuery(normalizedQuery)) {
      coveredMentions.add(normalizeEntityText(aliasMatch.matchedAlias));
      candidates.push({
        value: aliasMatch.rawText,
        normalized: aliasMatch.canonical,
        confidence: aliasMatch.confidence,
        type: aliasMatch.type,
        aliasMatch,
      });
    }

    for (const [raw, normalized, type, confidence] of canonicalEntityAliases
      .flatMap(([pattern, name, entityType]) => {
      const match = input.resolvedQuery.match(pattern);

      return match ? [[match[0], name, entityType, 0.99] as const] : [];
    })) {
      coveredMentions.add(raw.toLocaleLowerCase());
      candidates.push({ value: raw, normalized, type, confidence });
    }
    for (const [alias, normalized] of Object.entries(genreAliases))
      if (new RegExp(`\\b${alias.replace(/[-\s]/g, '[-\\s]?')}\\b`, 'i').test(input.resolvedQuery))
        candidates.push({ value: normalized, normalized, confidence: 0.97 });

    const portrayedCharacter = input.resolvedQuery.match(
      /\b(?:who\s+played|who\s+portrayed)\s+([A-Z][\p{L}\p{N}'’:-]*(?:\s+[A-Z][\p{L}\p{N}'’:-]*){0,4})\b/iu,
    )?.[1];
    if (portrayedCharacter) {
      coveredMentions.add(normalizeEntityText(portrayedCharacter));
      candidates.push({
        value: portrayedCharacter,
        normalized: portrayedCharacter,
        confidence: 0.98,
        type: 'CHARACTER',
      });
    }

    if (/\bNolan\b/i.test(input.resolvedQuery)) {
      coveredMentions.add('nolan');
      candidates.push({
        value: 'Christopher Nolan',
        normalized: 'Christopher Nolan',
        confidence: 0.98,
        type: 'DIRECTOR',
      });
    }
    for (const match of input.resolvedQuery.matchAll(/\b[A-Z][\p{L}\p{N}'’:-]*(?:\s+(?:(?:and|of|the|a|an|in|on|to|for)\s+)?(?:[A-Z][\p{L}\p{N}'’:-]*|\d+)){0,7}\b/gu))
      if (![...coveredMentions].some((mention) =>
        normalizeEntityText(match[0]).includes(mention)))
        candidates.push({
          value: match[0],
          confidence: 0.94,
          matchingRule: 'CAPITALIZED_PHRASE',
        });
    for (const entity of input.resolvedContextEntities)
      candidates.push({
        value: entity,
        normalized: entity,
        confidence: 0.99,
        matchingRule: 'CONVERSATION_CONTEXT',
      });

    const entities: ExtractedEntity[] = [];
    const seen = new Set<string>();
    for (const candidate of candidates) {
      const cleaned = cleanCandidate(candidate.value);
      if (!validCandidate(cleaned)) continue;
      const fuzzyAlias = candidate.aliasMatch ?? EntityAliasDictionary.match(cleaned);
      const normalizedValue = candidate.normalized ?? fuzzyAlias?.canonical
        ?? (/^[a-z0-9 '’:-]+$/i.test(cleaned) ? titleCase(cleaned) : cleaned);
      const key = normalizedValue.toLocaleLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      entities.push({
        type: candidate.type ?? fuzzyAlias?.type
          ?? typeFor(normalizedValue, input.resolvedQuery),
        value: cleaned,
        normalizedValue,
        confidence: fuzzyAlias
          ? Math.min(candidate.confidence, fuzzyAlias.confidence)
          : candidate.confidence,
      });
    }
    const result = entityExtractionResultSchema.parse({
      entities,
      confidence: entities.length
        ? Math.min(...entities.map(({ confidence }) => confidence))
        : 0.95,
      matches: entities.map((entity) => {
        const candidate = candidates.find(({ normalized, value }) =>
          (normalized ?? value).toLocaleLowerCase()
          === entity.normalizedValue.toLocaleLowerCase()
          || value.toLocaleLowerCase() === entity.value.toLocaleLowerCase());
        const alias = candidate?.aliasMatch ?? EntityAliasDictionary.match(entity.value);

        return {
          rawText: entity.value,
          normalizedText: normalizeEntityText(entity.normalizedValue),
          candidateEntities: [{
            type: entity.type,
            value: entity.normalizedValue,
            confidence: entity.confidence,
          }],
          confidence: entity.confidence,
          matchedAlias: alias?.matchedAlias ?? null,
          matchingRule: alias?.matchingRule
            ?? candidate?.matchingRule
            ?? 'CAPITALIZED_PHRASE',
        };
      }),
    });
    span.setAttribute('entity.count', result.entities.length);
    span.setAttribute('entity.confidence', result.confidence);
    span.end();
    logger.info({
      originalQuery: input.originalQuery,
      resolvedQuery: input.resolvedQuery,
      entities: result.entities,
      matches: result.matches,
      aliasMatches: result.matches.filter(({ matchingRule }) =>
        matchingRule === 'ALIAS').length,
      fuzzyMatches: result.matches.filter(({ matchingRule }) =>
        matchingRule === 'FUZZY').length,
      confidence: result.confidence,
      latencyMs: Math.round(performance.now() - startedAt),
    }, 'Entity extraction completed');

    return result;
  }
}
