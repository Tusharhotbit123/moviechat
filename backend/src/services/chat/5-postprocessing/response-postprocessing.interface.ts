import type { GenerationResult } from '@/services/chat/4-generation/generation-engine.interface.js';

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
