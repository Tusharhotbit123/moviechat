export type QueryMetadata = Readonly<{
  characterCount: number;
  wordCount: number;
  tokenCount: number;
  semanticTokenCount: number;
  sentenceCount: number;
  urlCount: number;
  emailCount: number;
  emojiCount: number;
  numberCount: number;
  punctuationCount: number;
}>;

export type QueryFlags = Readonly<{
  isQuestion: boolean;
  hasUrls: boolean;
  hasEmails: boolean;
  hasEmojis: boolean;
  hasNumbers: boolean;
  hasCode: boolean;
  hasPunctuation: boolean;
  hasNonAscii: boolean;
}>;

export type ProcessingContext = Readonly<{
  originalQuery: string;
  normalizedQuery: string;
  tokens: readonly string[];
  semanticTokens: readonly string[];
  sentences: readonly string[];
  metadata: QueryMetadata;
  flags: QueryFlags;
  language: string;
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
  tokens: [],
  semanticTokens: [],
  sentences: [],
  metadata: {
    characterCount: 0,
    wordCount: 0,
    tokenCount: 0,
    semanticTokenCount: 0,
    sentenceCount: 0,
    urlCount: 0,
    emailCount: 0,
    emojiCount: 0,
    numberCount: 0,
    punctuationCount: 0,
  },
  flags: {
    isQuestion: false,
    hasUrls: false,
    hasEmails: false,
    hasEmojis: false,
    hasNumbers: false,
    hasCode: false,
    hasPunctuation: false,
    hasNonAscii: false,
  },
  language: 'und',
});
