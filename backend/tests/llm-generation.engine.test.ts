import { describe, expect, it, vi } from 'vitest';
import { env } from '@/config';
import type { LLMGateway, LLMProvider } from '@/interfaces/llm';
import type { PromptAssemblyResult } from '@/interfaces/prompt';
import { LLMGenerationEngine } from '@/services/chat/generation';

const prompt: PromptAssemblyResult = {
  systemPrompt: 'Use only verified context.',
  userPrompt: 'What is Arrival about?',
  history: [],
  references: [],
  evidenceIds: [],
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
      initialize: async () => undefined,
      chat,
      stream: async function* () {
        yield 'A generated ';
        yield 'answer.';
      },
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
      maxTokens: env.ANSWER_MAX_TOKENS,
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
});
