import { useCallback, useEffect, useRef, useState } from "react";
import { conversationApi, streamChat } from "@/api";
import { responseCache } from "@/services";
import type {
  ChatMessage,
  Conversation,
  Source,
  StructuredBlock,
} from "@/types";
import { asText, extractMovieIds, makeId } from "@/utils";

export function useChat() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [conversationId, setConversationId] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("Ready");
  const abortRef = useRef<AbortController | null>(null);
  const loadConversations = useCallback(
    () =>
      conversationApi
        .list()
        .then(setConversations)
        .catch(() => setConversations([])),
    [],
  );
  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  const newChat = useCallback(() => {
    abortRef.current?.abort();
    setConversationId("");
    setMessages([]);
    setInput("");
  }, []);
  const deleteConversation = useCallback(
    async (id: string) => {
      const snapshot = conversations;
      setConversations((items) => items.filter((item) => item.id !== id));
      try {
        await conversationApi.remove(id);
        if (id === conversationId) newChat();
      } catch (cause) {
        setConversations(snapshot);
        throw cause;
      }
    },
    [conversationId, conversations, newChat],
  );
  const openConversation = useCallback(async (id: string) => {
    abortRef.current?.abort();
    setStatus("Loading conversation…");
    try {
      const item = await conversationApi.get(id);
      setConversationId(id);
      setMessages(
        [...item.messages].reverse().map((message) => ({
          id: message.id,
          role: message.role === "USER" ? "user" : "assistant",
          content: message.content,
          sources: message.sources,
          blocks: message.blocks,
          latencyMs:
            typeof message.metadata?.latencyMs === "number"
              ? message.metadata.latencyMs
              : undefined,
        })),
      );
    } finally {
      setStatus("Ready");
    }
  }, []);

  const submitPrompt = useCallback(
    async (rawPrompt: string, bypassCache = false) => {
      const prompt = rawPrompt.trim();
      if (!prompt || busy) return;
      const cached = bypassCache ? undefined : responseCache.get(prompt);
      setInput("");
      const userMessage: ChatMessage = {
        id: makeId(),
        role: "user",
        content: prompt,
      };
      if (cached) {
        setMessages((items) => [
          ...items,
          userMessage,
          {
            id: makeId(),
            role: "assistant",
            content: cached.answer,
            question: prompt,
            sources: cached.citations,
            blocks: cached.blocks,
            cached: true,
            latencyMs: cached.latencyMs,
          },
        ]);
        setStatus("Answered from recent cache");
        setTimeout(() => setStatus("Ready"), 1400);
        return;
      }
      const assistantId = makeId();
      setBusy(true);
      setStatus("Searching your movie knowledge…");
      setMessages((items) => [
        ...items,
        userMessage,
        { id: assistantId, role: "assistant", content: "", question: prompt },
      ]);
      const controller = new AbortController();
      abortRef.current = controller;
      let sources: Source[] = [];
      let blocks: StructuredBlock[] = [];
      let answer = "";
      let layers: string[] = [];
      let latencyMs: number | undefined;
      try {
        let id = conversationId;
        if (!id) {
          const created = await conversationApi.create(prompt.slice(0, 70));
          id = created.id;
          setConversationId(id);
          void loadConversations();
        }
        await streamChat(
          id,
          prompt,
          (eventName, data) => {
            if (eventName === "status")
              setStatus(asText(data.message ?? data.stage, "Working…"));
            if (eventName === "sources") {
              sources = data as unknown as Source[];
              layers = [
                ...new Set(
                  sources.map((source) => String(source.layer ?? "local")),
                ),
              ];
              setStatus("Writing answer…");
            }
            if (["content", "structured", "response"].includes(eventName)) {
              const next = Array.isArray(data.blocks)
                ? (data.blocks as StructuredBlock[])
                : [data as StructuredBlock];
              blocks = [...blocks, ...next];
              setMessages((items) =>
                items.map((item) =>
                  item.id === assistantId ? { ...item, blocks, sources } : item,
                ),
              );
            }
            if (eventName === "token" && typeof data.token === "string") {
              answer += data.token;
              setMessages((items) =>
                items.map((item) =>
                  item.id === assistantId
                    ? { ...item, content: answer, sources, blocks }
                    : item,
                ),
              );
            }
            if (eventName === "done" && typeof data.latencyMs === "number") {
              latencyMs = data.latencyMs;
              setMessages((items) =>
                items.map((item) =>
                  item.id === assistantId ? { ...item, latencyMs } : item,
                ),
              );
            }
            if (eventName === "error")
              throw new Error(asText(data.message, "Chat failed"));
          },
          controller.signal,
        );
        setMessages((items) =>
          items.map((item) =>
            item.id === assistantId
              ? { ...item, content: answer, sources, blocks, latencyMs }
              : item,
          ),
        );
        if (answer.trim()) {
          responseCache.set({
            question: prompt,
            answer,
            retrievalLayers: layers,
            citations: sources,
            movieIds: extractMovieIds(blocks),
            blocks,
            timestamp: Date.now(),
            latencyMs,
          });
        }
        setStatus("Ready");
      } catch (cause) {
        if (cause instanceof DOMException && cause.name === "AbortError") {
          setStatus("Stopped");
          setMessages((items) =>
            items.map((item) =>
              item.id === assistantId && !item.content
                ? { ...item, content: "Generation stopped." }
                : item,
            ),
          );
        } else {
          const detail =
            cause instanceof Error ? cause.message : "Unknown error";
          setStatus("Unavailable");
          setMessages((items) =>
            items.map((item) =>
              item.id === assistantId
                ? {
                    ...item,
                    content:
                      item.content || `I couldn't answer that: ${detail}`,
                    error: true,
                  }
                : item,
            ),
          );
        }
      } finally {
        setBusy(false);
        abortRef.current = null;
      }
    },
    [busy, conversationId, loadConversations],
  );

  const regenerate = useCallback(
    (message: ChatMessage) => {
      if (!message.question || busy) return;
      setMessages((items) => items.filter((item) => item.id !== message.id));
      void submitPrompt(message.question, true);
    },
    [busy, submitPrompt],
  );
  const stop = useCallback(() => abortRef.current?.abort(), []);
  return {
    conversations,
    conversationId,
    messages,
    input,
    setInput,
    busy,
    status,
    newChat,
    openConversation,
    deleteConversation,
    submitPrompt,
    regenerate,
    stop,
  };
}
