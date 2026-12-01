export type GenerationResult = Readonly<{
  response: string;
  model: string;
  provider: string;
  inputTokens: number;
  outputTokens: number;
  generationTimeMs: number;
  finishReason: 'stop' | 'length';
}>;
