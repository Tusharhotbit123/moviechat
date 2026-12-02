/** App-wide settings. The chat service URL is the only one that varies by environment. */
export const config = {
  // The browser calls the chat service directly, not through a Next.js rewrite (which caps requests at 120 s).
  chatUrl: (
    process.env.NEXT_PUBLIC_CHAT_URL?.trim() || "http://localhost:4000"
  ).replace(/\/+$/, ""),
  maxQuestionLength: 10_000,
  maxConversations: 30,
  composerMaxHeight: 200,
  scrollThreshold: 96,
} as const;
