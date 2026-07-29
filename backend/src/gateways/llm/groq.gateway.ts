import type { LLMGateway } from '@/interfaces/llm';
import { createOpenAiCompatibleGateway } from './openai-compatible.gateway.js';

export const createGroqGateway = (configuration: {
  model: string;
  apiKey: string;
  baseUrl: string;
}): LLMGateway =>
  createOpenAiCompatibleGateway({
    provider: 'groq',
    ...configuration,
  });
