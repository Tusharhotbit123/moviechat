import type { Source } from "@/types/chat";
import { config } from "./config";

export type HistoryMessage = { role: "user" | "assistant"; content: string };

/** The chat service's reply to one turn (`POST /api/chat`). */
export type TurnOutcome = {
  status: "SUCCESS" | "INSUFFICIENT_EVIDENCE" | "GENERATION_FAILURE";
  answer: string;
  sources: Source[];
};

type ErrorBody = { error?: { message?: string } };

/** Validates a question before it is sent; returns the reason it can't be, or null. */
export function questionProblem(question: string): string | null {
  if (!question.trim()) return "Type a question first.";
  if (question.length > config.maxQuestionLength)
    return `Questions can be up to ${config.maxQuestionLength.toLocaleString()} characters.`;

  return null;
}

/** One question plus the earlier messages in, one answer out. The service keeps no state. */
export async function askChat(
  query: string,
  history: HistoryMessage[],
  signal?: AbortSignal,
): Promise<TurnOutcome> {
  const response = await fetch(`${config.chatUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, history }),
    signal,
  });
  const body: unknown = await response.json().catch(() => null);

  // A 503 still carries a TurnOutcome (the model failed); other errors carry { error: { message } }.
  if (!response.ok && response.status !== 503) {
    const message = (body as ErrorBody | null)?.error?.message;
    throw new Error(message ?? `The chat service answered ${response.status}.`);
  }
  if (!body) throw new Error("The chat service sent an empty reply.");

  const outcome = body as TurnOutcome;

  return outcome;
}
