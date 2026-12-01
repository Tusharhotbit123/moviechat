export type GenerationResult = Readonly<{
  response: string;
  model: string;
  provider: string;
  generationTimeMs: number;
  finishReason: 'stop' | 'length';
}>;
