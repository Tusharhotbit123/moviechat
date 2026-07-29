import type { LLMGateway } from '@/interfaces/llm';
import type { PromptAssemblyResult } from '@/interfaces/prompt';

export type GenerationFinishReason = 'stop' | 'length';

export type GenerationResult = Readonly<{
  response: string;
  model: string;
  provider: string;
  inputTokens: number;
  outputTokens: number;
  generationTimeMs: number;
  finishReason: GenerationFinishReason;
}>;

export type GenerationOptions = Readonly<{
  providers?: readonly LLMGateway[];
  timeoutMs?: number;
  signal?: AbortSignal;
  maxTokens?: number;
  temperature?: number;
}>;

export interface GenerationEngine {
  readonly generate: (
    prompt: PromptAssemblyResult,
    options?: GenerationOptions,
  ) => Promise<GenerationResult>;
  readonly stream: (
    prompt: PromptAssemblyResult,
    options?: GenerationOptions,
  ) => AsyncGenerator<string, GenerationResult>;
}
