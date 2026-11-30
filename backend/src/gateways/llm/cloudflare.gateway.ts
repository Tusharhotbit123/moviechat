import type { LLMGateway } from '@/interfaces/llm';
import { createOpenAiCompatibleGateway } from './openai-compatible.gateway.js';

/** Reasoning models (gpt-oss) can think for well over the shared client's 30 s. */
const CLOUDFLARE_TIMEOUT_MS = 120_000;

/**
 * Cloudflare Workers AI through its OpenAI-compatible endpoint:
 * https://api.cloudflare.com/client/v4/accounts/<account id>/ai/v1
 * Models are named like "@cf/openai/gpt-oss-120b".
 */
export const createCloudflareGateway = (configuration: {
  model: string;
  apiToken: string;
  accountId: string;
  baseUrl: string;
}): LLMGateway =>
  createOpenAiCompatibleGateway({
    provider: 'cloudflare',
    model: configuration.model,
    apiKey: configuration.apiToken,
    baseUrl: configuration.baseUrl.replace('{account_id}', configuration.accountId),
    timeoutMs: CLOUDFLARE_TIMEOUT_MS,
  });
