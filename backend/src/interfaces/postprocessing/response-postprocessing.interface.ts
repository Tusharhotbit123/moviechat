import type { GenerationResult } from '@/interfaces/generation';

export type ResponseSource = Readonly<{
  id: string;
  source: string;
  section?: string;
}>;

export type ResponsePostProcessingInput = Readonly<{
  generation: GenerationResult;
  sources?: readonly ResponseSource[];
  citationIds?: readonly string[];
  metadata?: Readonly<Record<string, unknown>>;
}>;

export type ResponsePostProcessingResult = Readonly<{
  message: string;
  citations: readonly string[];
  sources: readonly ResponseSource[];
  metadata: Readonly<Record<string, unknown>>;
}>;

export type ResponsePostProcessingDiagnostics = Readonly<{
  result: ResponsePostProcessingResult;
  responseLength: number;
  citationsAdded: number;
  processingTimeMs: number;
}>;

export interface ResponseSafetyFilter {
  readonly name: string;
  readonly apply: (response: string) => string;
}
