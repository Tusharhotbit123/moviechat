import type { Conversation } from "@/types";
import { request } from "./client";
export const conversationApi = {
  list: () =>
    request<{ items: Conversation[] }>("/conversations?limit=30").then(
      (result) => result.items,
    ),
  get: (id: string) => request<Conversation>(`/conversations/${id}`),
  create: (title: string) =>
    request<Conversation>("/conversations", {
      method: "POST",
      body: JSON.stringify({ title }),
    }),
  remove: (id: string) =>
    request<{ deleted: true }>(`/conversations/${id}`, { method: "DELETE" }),
};
