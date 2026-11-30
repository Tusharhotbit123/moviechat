import type { ChatMessage } from '@/interfaces/chat';

export interface LlmGenerationOptions {
  temperature?: number;
  maxTokens?: number;
}

export interface LlmChatRequest extends LlmGenerationOptions {
  messages: ChatMessage[];
}

export type LLMProvider =
  'ollama' | 'groq' | 'gemini' | 'openrouter' | 'mistral' | 'sarvam' | 'cloudflare';

export const OPENROUTER_LLAMA_MODEL = 'meta-llama/llama-3.3-70b-instruct';

export interface LLMGateway {
  readonly name: LLMProvider;
  readonly model: string;
  initialize(): Promise<void>;
  healthCheck?(): Promise<void>;
  chat(request: LlmChatRequest): Promise<string>;
  stream(request: LlmChatRequest): AsyncIterable<string>;
}
