import type {
  QueryEntityType,
  QueryFilters,
  QueryTask,
} from '@/interfaces/query-understanding';

export type ConversationContextEntity = Readonly<{
  type: QueryEntityType;
  name: string;
  role: string | null;
}>;

export type ConversationContextGroup = Readonly<{
  type: QueryEntityType;
  kind: 'comparison' | 'recommendation' | 'result';
  members: readonly string[];
}>;

export type ConversationContextCarryover = Readonly<{
  task: QueryTask;
  filters: QueryFilters;
}>;

export type ConversationContextEntry = Readonly<{
  entities: readonly ConversationContextEntity[];
  groups: readonly ConversationContextGroup[];
  carryover: ConversationContextCarryover | null;
}>;

export type PendingConversationReference = Readonly<{
  start: number;
  end: number;
  expectedTypes: readonly QueryEntityType[];
  cardinality: 'SINGULAR' | 'PLURAL';
  candidates: readonly Readonly<{ type: QueryEntityType; name: string }>[];
}>;

export type PendingConversationClarification = Readonly<{
  originalQuery: string;
  references: readonly PendingConversationReference[];
}>;
