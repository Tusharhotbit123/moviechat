import { ConversationManagerService } from './conversation-manager.service.js';

/** API-compatible chat entry point. ConversationManagerService owns orchestration. */
export class ChatService {
  static respond(
    userId: string,
    conversationId: string,
    query: string,
  ): AsyncIterable<{ event: string; data: unknown }> {
    return ConversationManagerService.respond(userId, conversationId, query);
  }
}

