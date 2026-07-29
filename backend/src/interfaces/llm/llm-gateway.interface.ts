import type { ChatMessage } from '@/interfaces/chat';

export interface LlmGenerationOptions {
  temperature?: number;
  maxTokens?: number;
}

export interface LlmChatRequest extends LlmGenerationOptions {
  messages: ChatMessage[];
}

export interface LlmGenerateRequest extends LlmGenerationOptions {
  prompt: string;
}

export type LLMProvider = 'ollama' | 'groq' | 'gemini' | 'openrouter';

export interface LLMGateway {
  readonly name: LLMProvider;
  readonly model: string;
  /** @deprecated Use model. Retained for compatibility with existing consumers. */
  readonly plannerModel: string;
  /** @deprecated Use model. Retained for compatibility with existing consumers. */
  readonly chatModel: string;
  initialize(): Promise<void>;
  healthCheck?(): Promise<void>;
  generate(request: LlmGenerateRequest): Promise<string>;
  chat(request: LlmChatRequest): Promise<string>;
  structuredChat(request: LlmChatRequest): Promise<string>;
  stream(request: LlmChatRequest): AsyncIterable<string>;
  jsonChat(request: {
    messages: ChatMessage[];
    maxTokens: number;
    timeoutMs: number;
  }): Promise<{
    content: string;
    usage: {
      promptTokens?: number;
      completionTokens?: number;
      totalTokens?: number;
    };
  }>;
}
