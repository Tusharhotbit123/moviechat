import type { ChatMessage } from '@/interfaces/chat';

export interface LlmGenerationOptions {
  temperature?: number;
  maxTokens?: number;
}

export interface LlmChatRequest extends LlmGenerationOptions {
  messages: ChatMessage[];
}

export type LLMProvider = 'ollama' | 'groq' | 'gemini' | 'openrouter';

export interface LLMGateway {
  readonly name: LLMProvider;
  readonly model: string;
  initialize(): Promise<void>;
  healthCheck?(): Promise<void>;
  chat(request: LlmChatRequest): Promise<string>;
  stream(request: LlmChatRequest): AsyncIterable<string>;
}
