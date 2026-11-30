import type { LLMGateway } from '@/interfaces/llm';
import { createOpenAiCompatibleGateway } from './openai-compatible.gateway.js';

/**
 * With reasoning on, sarvam-105b can think for well over 30 s on a full
 * prompt (seen: up to ~110 s under load); the shared 30 s HTTP timeout cut
 * those turns off. Matches the generation engine's own 120 s limit.
 */
const SARVAM_TIMEOUT_MS = 120_000;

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
    timeoutMs: SARVAM_TIMEOUT_MS,
  });
