import {
  OPENROUTER_LLAMA_MODEL,
  type LLMGateway,
} from '@/interfaces/llm';
import { createOpenAiCompatibleGateway } from './openai-compatible.gateway.js';

export const createOpenRouterGateway = (configuration: {
  model: string;
  apiKey: string;
  baseUrl: string;
}): LLMGateway => {
  if (configuration.model !== OPENROUTER_LLAMA_MODEL)
    throw new Error(`OpenRouter model must be ${OPENROUTER_LLAMA_MODEL}`);

  return createOpenAiCompatibleGateway({
    provider: 'openrouter',
    ...configuration,
  });
};
