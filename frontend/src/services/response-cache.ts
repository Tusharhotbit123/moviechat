import { CHAT } from "@/constants";
import type { CachedExchange } from "@/types";
const entries = new Map<string, CachedExchange>();
const keyFor = (question: string) => question.trim().toLocaleLowerCase();
export const responseCache = {
  get(question: string) {
    const key = keyFor(question);
    const item = entries.get(key);
    if (!item) return undefined;
    if (Date.now() - item.timestamp > CHAT.cacheTtlMs) {
      entries.delete(key);
      return undefined;
    }
    entries.delete(key);
    entries.set(key, item);
    return item;
  },
  set(item: CachedExchange) {
    const key = keyFor(item.question);
    entries.delete(key);
    entries.set(key, item);
    while (entries.size > CHAT.maxCacheEntries) {
      const oldest = entries.keys().next().value;
      if (oldest) entries.delete(oldest);
      else break;
    }
  },
};
