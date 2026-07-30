import type { QueryEntityType, QueryTask } from '@/interfaces/query-understanding';

export type ConversationEntitySource =
  | 'current_query'
  | 'conversation_memory'
  | 'comparison_memory'
  | 'recommendation_memory'
  | 'franchise_memory';

export type ResolvedConversationEntity = Readonly<{
  type: QueryEntityType;
  name: string;
  normalizedName: string;
  source: ConversationEntitySource;
  confidence: number;
}>;

export type ConversationReference = Readonly<{
  reference: string;
  resolvedTo: readonly string[];
  source: ConversationEntitySource | 'unresolved';
  status: 'RESOLVED' | 'AMBIGUOUS' | 'UNRESOLVED';
}>;

export type ConversationResolutionResult = Readonly<{
  rawQuery: string;
  resolvedQuery: string;
  resolvedEntities: readonly ResolvedConversationEntity[];
  resolvedConstraints: Readonly<
    Record<string, string | number | boolean | readonly string[]>
  >;
  conversationReferences: readonly ConversationReference[];
  recommendationSeedMovie: string | null;
  previousTask: QueryTask | null;
  confidence: number;
}>;

export type ConversationMemoryEntity = Readonly<{
  type: QueryEntityType;
  name: string;
}>;
