/** A source the answer cites. `[n]` in an answer refers to `sources[n - 1]`. */
export type Source = {
  id: string;
  title: string;
  sourceUri?: string;
};

export type Role = "user" | "assistant";

export type ChatMessage = {
  id: string;
  role: Role;
  content: string;
  /** The question an assistant message answers, used to retry it. */
  question?: string;
  sources?: Source[];
  /** Pending: the answer is still being fetched. */
  pending?: boolean;
  error?: boolean;
  latencyMs?: number;
};

/** A conversation kept in this browser. */
export type Conversation = {
  id: string;
  title: string;
  updatedAt: number;
  messages: ChatMessage[];
};
