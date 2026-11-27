import type { LLMGateway } from '@/interfaces/llm';
import { createOpenAiCompatibleGateway } from './openai-compatible.gateway.js';

/**
 * Sarvam AI chat completions (OpenAI-compatible, but the key goes in an
 * api-subscription-key header). sarvam-105b reasons before answering;
 * `reasoningEffort` trades that thinking for speed and tokens.
 */
export const createSarvamGateway = (configuration: {
  model: string;
  apiKey: string;
  baseUrl: string;
  reasoningEffort: 'none' | 'low' | 'medium' | 'high';
}): LLMGateway =>
  createOpenAiCompatibleGateway({
    provider: 'sarvam',
    model: configuration.model,
    apiKey: configuration.apiKey,
    baseUrl: configuration.baseUrl,
    authHeader: 'api-subscription-key',
    extraBody: { reasoning_effort: configuration.reasoningEffort },
  });
