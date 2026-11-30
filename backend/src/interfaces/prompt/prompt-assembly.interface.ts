export type PromptMessage = Readonly<{
  role: 'user' | 'assistant';
  content: string;
}>;

/**
 * One piece of evidence the model may cite, by `ref`: "1", "2"… for
 * retrieved chunks, "F1", "F2"… for catalog facts.
 */
export type PromptReference = Readonly<{
  ref: string;
  kind: 'chunk' | 'fact';
  /** Chunk id, or the movie id for a catalog fact. */
  id: string;
  movieTitle: string;
  section?: string;
  sourceUri: string;
  text: string;
}>;

export type PromptAssemblyResult = Readonly<{
  systemPrompt: string;
  userPrompt: string;
  /** Earlier turns, oldest first, sent as real chat messages. */
  history: readonly PromptMessage[];
  /** Messages after the user prompt, e.g. a correction request on retry. */
  followUp?: readonly PromptMessage[];
  references: readonly PromptReference[];
  /** Chunk ids included in the prompt. */
  evidenceIds: readonly string[];
  estimatedTokens: number;
}>;
