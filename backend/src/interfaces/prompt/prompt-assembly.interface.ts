import type { ContextAssemblyResult } from '@/interfaces/context';

export type PromptTemplate =
  | 'GREETING'
  | 'RAG_QUESTION'
  | 'MOVIE_RECOMMENDATION'
  | 'MOVIE_COMPARISON'
  | 'METADATA_QUERY'
  | 'FOLLOW_UP_CONVERSATION';

export type PromptAssemblyResult = Readonly<{
  template: PromptTemplate;
  systemPrompt: string;
  userPrompt: string;
  estimatedTokens: number;
  evidenceIds?: readonly string[];
  conversationBlocks?: number;
}>;

export type PromptAssemblyDiagnostics = Readonly<{
  result: PromptAssemblyResult;
  contextChunks: number;
  sectionsIncluded: readonly string[];
  conversationBlocks?: number;
  evidenceIds?: readonly string[];
  processingTimeMs: number;
}>;

export interface PromptTemplateDefinition {
  readonly name: PromptTemplate;
  readonly system: string;
  readonly user: string;
  readonly acceptedContextTypes: readonly ContextAssemblyResult['blocks'][number]['type'][];
}
