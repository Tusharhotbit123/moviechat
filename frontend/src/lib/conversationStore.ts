import type { Conversation } from "@/types/chat";
import { config } from "./config";

const KEY = "moviechat_conversations";

// Browser-only storage. Every access is guarded: storage can be unavailable (private mode,
// blocked site data), and the chat must still work without it.
function read(): Conversation[] {
  try {
    const items: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    const list = Array.isArray(items) ? (items as Conversation[]) : [];

    return list;
  } catch {
    return [];
  }
}

function write(items: Conversation[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(items));
  } catch {
    // The conversation just won't survive a reload.
  }
}

const newestFirst = (a: Conversation, b: Conversation) =>
  b.updatedAt - a.updatedAt;

export const conversationStore = {
  list: () => read().sort(newestFirst),
  get: (id: string) => read().find((item) => item.id === id),
  save(conversation: Conversation) {
    const others = read().filter((item) => item.id !== conversation.id);
    write(
      [conversation, ...others]
        .sort(newestFirst)
        .slice(0, config.maxConversations),
    );
  },
  remove: (id: string) => write(read().filter((item) => item.id !== id)),
};
