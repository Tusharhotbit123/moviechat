export type Source = {
  id: string;
  title: string;
  sourceUri?: string;
  uri?: string;
  score: number;
  layer?: string | number;
};
export type StructuredBlock = {
  type: string;
  data?: Record<string, unknown>;
  [key: string]: unknown;
};
export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  question?: string;
  sources?: Source[];
  blocks?: StructuredBlock[];
  error?: boolean;
  cached?: boolean;
};
export type Conversation = {
  id: string;
  title: string;
  messages: Array<{
    id: string;
    role: "USER" | "ASSISTANT";
    content: string;
    sources?: Source[];
    blocks?: StructuredBlock[];
  }>;
};
export type CachedExchange = {
  question: string;
  answer: string;
  retrievalLayers: string[];
  citations: Source[];
  movieIds: Array<string | number>;
  blocks: StructuredBlock[];
  timestamp: number;
};
