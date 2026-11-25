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
import { NlpQueryAnalyzer, type QueryExtraction } from './nlp-query-analyzer.service.js';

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
    const intent = resolution?.conversationReferences.some(
      ({ status }) => status !== 'RESOLVED',
    )
      ? Intent.CLARIFICATION
      : classified;
    const entities = new Map<string, QueryEntity>();
    const extractedEntities = dependencies.classifyEntities
      ? await dependencies.classifyEntities(extraction.entities)
      : extraction.entities;
    for (const entity of extractedEntities)
      entities.set(`${entity.type}:${entity.name.toLocaleLowerCase()}`, entity);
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
