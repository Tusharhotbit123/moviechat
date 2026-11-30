import type { LLMGateway } from '@/interfaces/llm';
import { createOpenAiCompatibleGateway } from './openai-compatible.gateway.js';

/** Mistral La Plateforme (OpenAI-compatible chat completions). */
export const createMistralGateway = (configuration: {
  model: string;
  apiKey: string;
  baseUrl: string;
}): LLMGateway =>
  createOpenAiCompatibleGateway({
    provider: 'mistral',
    ...configuration,
  });
