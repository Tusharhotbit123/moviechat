export const CHAT = {
  maxCacheEntries: 10,
  cacheTtlMs: 30 * 60 * 1000,
  composerMaxHeight: 192,
  scrollThreshold: 96,
} as const;
export const STARTER_PROMPTS = [
  "Recommend a thoughtful sci-fi film",
  "Explain the ending of Interstellar",
  "Compare Dune and Dune: Part Two",
  "What should I watch tonight?",
] as const;
