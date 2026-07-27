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

export interface LLMGateway {
  readonly name: 'Groq';
  readonly plannerModel: string;
  readonly chatModel: string;
  initialize(): Promise<void>;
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
