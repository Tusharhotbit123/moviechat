import {
  Intent,
  type QueryEntity,
  type QueryTask,
  type QueryUnderstanding,
} from '@/interfaces/query-understanding';
import type { ConversationResolutionResult } from '@/interfaces/conversations';
import type { CanonicalQuery } from '@/services/chat/preprocessing';
import {
  EntityTypeClassificationNetwork,
  IntentClassificationNetwork,
} from './neural-classifiers.service.js';
import { contentTokens } from './entity-linker.service.js';
import { NlpQueryAnalyzer, type QueryExtraction } from './nlp-query-analyzer.service.js';

/** Minimum content words for a query to be treated as a question, not small talk. */
const SUBSTANTIVE_CONTENT_TOKENS = 3;
/** Instructions about how to answer ("avoid spoilers, keep answers short") are not questions. */
const ANSWER_STYLE =
  /\b(?:spoilers?|answers?|repl(?:y|ies)|respond|responses?|brief|briefly|concise|shorter|longer|tone|format)\b/iu;

/**
 * The zero-shot intent model sometimes labels descriptive questions ("a rat
 * who dreams of becoming a chef") as greetings or clarifications. Real
 * clarification comes from unresolved references, never from the model.
 * A query that names a catalog entity, or has enough content words and is
 * not an instruction about answer style, is a question whatever the model says.
 */
const isSubstantive = (query: string, entities: readonly QueryEntity[]): boolean =>
  entities.some(({ source }) => source === 'catalog') ||
  (contentTokens(query).length >= SUBSTANTIVE_CONTENT_TOKENS &&
    !ANSWER_STYLE.test(query));

const taskFor = (intent: Intent): QueryTask => {
  if (intent === Intent.GENERAL_CHAT) return 'GREETING';
  if (intent === Intent.CLARIFICATION) return 'FOLLOW_UP_CONVERSATION';
  if (
    [Intent.RECOMMENDATION, Intent.LIST_RECOMMENDATION, Intent.SIMILAR_MOVIES].includes(
      intent,
    )
  )
    return 'MOVIE_RECOMMENDATION';
  if (intent === Intent.COMPARISON) return 'MOVIE_COMPARISON';
  if (intent === Intent.ENTITY_INFO) return 'METADATA_QUERY';

  return 'RAG_QUESTION';
};

export type QueryUnderstandingDependencies = Readonly<{
  classifyIntent: (query: string) => Promise<Intent>;
  classifyEntities?: (
    entities: readonly QueryEntity[],
  ) => Promise<readonly QueryEntity[]>;
}>;

const defaults: QueryUnderstandingDependencies = {
  classifyIntent: (query) => IntentClassificationNetwork.classify(query),
  classifyEntities: (entities) => EntityTypeClassificationNetwork.classify(entities),
};

export class QueryUnderstandingService {
  static async understand(
    query: CanonicalQuery,
    dependencies: QueryUnderstandingDependencies = defaults,
    resolution?: ConversationResolutionResult,
    extraction: QueryExtraction = NlpQueryAnalyzer.analyze(query.originalQuery),
  ): Promise<QueryUnderstanding> {
    const classified = await dependencies.classifyIntent(query.normalizedQuery);
    // Catalog-linked entities already have a confirmed type.
    const unconfirmed = extraction.entities.filter(({ source }) => source !== 'catalog');
    const classifiedEntities =
      dependencies.classifyEntities && unconfirmed.length
        ? await dependencies.classifyEntities(unconfirmed)
        : unconfirmed;
    const extractedEntities = [
      ...extraction.entities.filter(({ source }) => source === 'catalog'),
      ...classifiedEntities,
    ];
    const intent = resolution?.conversationReferences.some(
      ({ status }) => status !== 'RESOLVED',
    )
      ? Intent.CLARIFICATION
      : (classified === Intent.GENERAL_CHAT || classified === Intent.CLARIFICATION) &&
          isSubstantive(query.originalQuery, extractedEntities)
        ? Intent.MOVIE_FACT
        : classified;
    const entities = new Map<string, QueryEntity>();
    for (const entity of extractedEntities)
      entities.set(
        `${entity.type}:${entity.movieId ?? entity.name.toLocaleLowerCase()}`,
        entity,
      );
    for (const entity of resolution?.resolvedEntities ?? [])
      entities.set(`${entity.type}:${entity.normalizedName.toLocaleLowerCase()}`, {
        type: entity.type,
        name: entity.normalizedName,
      });

    return Object.freeze({
      intent,
      task: taskFor(intent),
      entities: Object.freeze([...entities.values()]),
      filters: extraction.filters,
    });
  }
}
