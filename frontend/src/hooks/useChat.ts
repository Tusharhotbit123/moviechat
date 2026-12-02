import { useCallback, useRef, useState } from "react";
import { askChat, questionProblem, type HistoryMessage } from "@/lib/chatApi";
import type { ChatMessage } from "@/types/chat";

const newId = () => crypto.randomUUID();

// The chat service is stateless: every turn sends the earlier, successful messages as history.
const historyOf = (messages: ChatMessage[]): HistoryMessage[] =>
  messages
    .filter((message) => message.content && !message.error && !message.pending)
    .map(({ role, content }) => ({ role, content }));

/** Owns the current conversation in memory: sending, stopping, and retrying. */
export function useChat() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  /** Sends a question; `base` replaces the current messages (used by retry). */
  const send = useCallback(
    async (rawQuestion: string, base?: ChatMessage[]) => {
      const question = rawQuestion.trim();
      if (busy || questionProblem(question)) return;

      const earlier = base ?? messages;
      const asked: ChatMessage = {
        id: newId(),
        role: "user",
        content: question,
      };
      const pending: ChatMessage = {
        id: newId(),
        role: "assistant",
        content: "",
        question,
        pending: true,
      };
      setMessages([...earlier, asked, pending]);
      setBusy(true);

      const controller = new AbortController();
      abortRef.current = controller;
      const startedAt = performance.now();
      let answer: ChatMessage;
      try {
        const outcome = await askChat(
          question,
          historyOf(earlier),
          controller.signal,
        );
        answer = {
          ...pending,
          pending: false,
          content: outcome.answer,
          sources: outcome.sources,
          error: outcome.status === "GENERATION_FAILURE",
          latencyMs: Math.round(performance.now() - startedAt),
        };
      } catch (cause) {
        const stopped =
          cause instanceof DOMException && cause.name === "AbortError";
        const reason =
          cause instanceof Error ? cause.message : "Something went wrong.";
        answer = stopped
          ? { ...pending, pending: false, content: "Stopped." }
          : { ...pending, pending: false, content: reason, error: true };
      } finally {
        abortRef.current = null;
        setBusy(false);
      }

      setMessages([...earlier, asked, answer]);
    },
    [busy, messages],
  );

  /** Asks an answered question again, replacing that question and its answer. */
  const retry = useCallback(
    (message: ChatMessage) => {
      if (!message.question || busy) return;
      const index = messages.findIndex((item) => item.id === message.id);
      void send(message.question, messages.slice(0, Math.max(0, index - 1)));
    },
    [busy, messages, send],
  );

  const stop = useCallback(() => abortRef.current?.abort(), []);

  return { messages, busy, send, retry, stop };
}
