export type GenerationResult = Readonly<{
  response: string;
  model: string;
  provider: string;
  inputTokens: number;
  outputTokens: number;
  generationTimeMs: number;
  finishReason: 'stop' | 'length';
}>;

export type GenerationOptions = Readonly<{
  signal?: AbortSignal;
  maxTokens?: number;
  temperature?: number;
}>;
