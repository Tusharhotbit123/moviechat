import { describe, expect, it, vi } from 'vitest';
import type { LLMGateway, LLMProvider } from '@/interfaces/llm';
import type { PromptAssemblyResult } from '@/interfaces/prompt';
import { LLMGenerationEngine } from '@/services/generation';

const prompt: PromptAssemblyResult = {
  template: 'RAG_QUESTION',
  systemPrompt: 'Use only verified context.',
  userPrompt: 'What is Arrival about?',
  estimatedTokens: 12,
};

const gateway = (
  provider: LLMProvider,
  model: string,
  response = 'A generated answer.',
): { provider: LLMGateway; chat: ReturnType<typeof vi.fn> } => {
  const chat = vi.fn().mockResolvedValue(response);

  return {
    provider: {
      name: provider,
      model,
      plannerModel: model,
      chatModel: model,
      initialize: async () => undefined,
      generate: vi.fn().mockResolvedValue(response),
      chat,
      structuredChat: vi.fn().mockResolvedValue(response),
      stream: async function* () {
        yield 'A generated ';
        yield 'answer.';
      },
      jsonChat: vi.fn().mockResolvedValue({ content: response, usage: {} }),
    },
    chat,
  };
};

describe('LLM Generation Engine', () => {
  it('passes only assembled messages to the provider and returns compact metadata', async () => {
    const { provider, chat } = gateway('groq', 'test-model');
    const result = await LLMGenerationEngine.generate(prompt, { providers: [provider] });

    expect(chat).toHaveBeenCalledWith({
      messages: [
        { role: 'system', content: prompt.systemPrompt },
        { role: 'user', content: prompt.userPrompt },
      ],
      temperature: 0.2,
      maxTokens: 1_500,
    });
    expect(result).toMatchObject({
      response: 'A generated answer.',
      model: 'test-model',
      provider: 'groq',
      finishReason: 'stop',
    });
    expect(result.inputTokens).toBeGreaterThan(0);
    expect(result.outputTokens).toBeGreaterThan(0);
  });

  it('fails over to the next injected provider', async () => {
    const first = gateway('groq', 'first');
    first.chat.mockRejectedValueOnce(new Error('provider unavailable'));
    const second = gateway('ollama', 'second', 'Fallback response');

    const result = await LLMGenerationEngine.generate(prompt, {
      providers: [first.provider, second.provider],
    });

    expect(result.provider).toBe('ollama');
    expect(result.response).toBe('Fallback response');
  });

  it('supports cancellation', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      LLMGenerationEngine.generate(prompt, {
        providers: [gateway('groq', 'model').provider],
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'GenerationCancelledError' });
  });

  it('enforces an engine-level timeout', async () => {
    const provider = gateway('groq', 'slow-model');
    provider.chat.mockReturnValueOnce(new Promise(() => undefined));

    await expect(
      LLMGenerationEngine.generate(prompt, {
        providers: [provider.provider],
        timeoutMs: 5,
      }),
    ).rejects.toMatchObject({ name: 'GenerationTimeoutError' });
  });

  it('supports streaming and returns final generation metadata', async () => {
    const stream = LLMGenerationEngine.stream(prompt, {
      providers: [gateway('groq', 'stream-model').provider],
    });
    const chunks: string[] = [];
    let final;

    while (true) {
      const next = await stream.next();
      if (next.done) {
        final = next.value;
        break;
      }
      chunks.push(next.value);
    }

    expect(chunks).toEqual(['A generated ', 'answer.']);
    expect(final).toMatchObject({
      response: 'A generated answer.',
      model: 'stream-model',
      provider: 'groq',
    });
  });
});
