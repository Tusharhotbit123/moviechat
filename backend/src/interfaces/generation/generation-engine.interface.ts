import type { LLMGateway } from '@/interfaces/llm';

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
