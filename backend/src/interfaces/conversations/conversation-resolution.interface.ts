import type { QueryEntityType } from '@/interfaces/query-understanding';
import type {
  ConversationContextCarryover,
  PendingConversationClarification,
} from './conversation-context.interface.js';

export type ConversationCardinality = 'SINGULAR' | 'PLURAL';

export type ConversationDiscourseEntity = Readonly<{
  type: QueryEntityType;
  name: string;
  role: string | null;
  mentionIndex: number;
}>;

export type ResolvedConversationEntity = Readonly<{
  type: QueryEntityType;
  name: string;
  normalizedName: string;
}>;

export type ConversationReferenceCandidate = Readonly<{
  type: QueryEntityType;
  name: string;
}>;

export type ConversationReference = Readonly<{
  reference: string;
  resolvedTo: readonly string[];
  status: 'RESOLVED' | 'AMBIGUOUS' | 'UNRESOLVED';
  candidates: readonly ConversationReferenceCandidate[];
}>;

export type ConversationResolutionResult = Readonly<{
  status: 'RESOLVED' | 'AMBIGUOUS' | 'UNRESOLVED';
  rawQuery: string;
  resolvedQuery: string;
  resolvedEntities: readonly ResolvedConversationEntity[];
  currentTurnDiscourse: readonly ConversationDiscourseEntity[];
  conversationReferences: readonly ConversationReference[];
  carryover: ConversationContextCarryover | null;
  pendingClarification: PendingConversationClarification | null;
}>;
