import type { GenerationResult } from '@/interfaces/generation';

export type ResponsePostProcessingInput = Readonly<{
  generation: GenerationResult;
  metadata?: Readonly<Record<string, unknown>>;
}>;

export type ResponsePostProcessingResult = Readonly<{
  message: string;
  metadata: Readonly<Record<string, unknown>>;
}>;

export type ResponsePostProcessingDiagnostics = Readonly<{
  result: ResponsePostProcessingResult;
  responseLength: number;
  processingTimeMs: number;
}>;

export interface ResponseSafetyFilter {
  readonly name: string;
  readonly apply: (response: string) => string;
}
