export type ProcessingContext = Readonly<{
  originalQuery: string;
  normalizedQuery: string;
  semanticTokens: readonly string[];
}>;

export type CanonicalQuery = ProcessingContext;

export interface QueryProcessor {
  readonly name: string;
  process(context: ProcessingContext): ProcessingContext;
}

export type PreprocessingDebugResult = Readonly<{
  result: CanonicalQuery;
  processors: readonly string[];
  stageCount: number;
  executionTimeMs: number;
}>;

export const emptyContext = (originalQuery: string): ProcessingContext => ({
  originalQuery,
  normalizedQuery: originalQuery,
  semanticTokens: [],
});
