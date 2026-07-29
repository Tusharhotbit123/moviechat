import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createGeminiGateway,
  createGroqGateway,
  createOllamaGateway,
  createOpenRouterGateway,
} from '@/gateways/llm';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('provider LLM gateways', () => {
  it('uses the configured Groq endpoint and model for structured generation', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: '{"answer":"ok"}' } }],
      usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const gateway = createGroqGateway({
      model: 'configured-groq-model',
      apiKey: 'secret',
      baseUrl: 'https://groq.example/openai/v1',
    });

    await expect(gateway.jsonChat({
      messages: [{ role: 'user', content: 'plan' }],
      maxTokens: 100,
      timeoutMs: 1_000,
    })).resolves.toMatchObject({
      content: '{"answer":"ok"}',
      usage: { totalTokens: 5 },
    });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://groq.example/openai/v1/chat/completions',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({
      model: 'configured-groq-model',
      response_format: { type: 'json_object' },
    });
  });

  it('preserves Groq answer generation and streaming request behavior', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        choices: [{ message: { content: '{"answer":"grounded"}' } }],
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(
        'data: {"choices":[{"delta":{"content":"one"}}]}\n\n'
        + 'data: {"choices":[{"delta":{"content":" two"}}]}\n\n'
        + 'data: [DONE]\n\n',
        { status: 200 },
      ));
    vi.stubGlobal('fetch', fetchMock);
    const gateway = createGroqGateway({
      model: 'configured-groq-answer',
      apiKey: 'secret',
      baseUrl: 'https://groq.example/openai/v1',
    });

    await expect(gateway.structuredChat({
      messages: [{ role: 'user', content: 'answer' }],
      maxTokens: 150,
    })).resolves.toBe('{"answer":"grounded"}');
    const tokens: string[] = [];
    for await (const token of gateway.stream({
      messages: [{ role: 'user', content: 'stream' }],
      maxTokens: 150,
    })) tokens.push(token);

    expect(tokens).toEqual(['one', ' two']);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({
      model: 'configured-groq-answer',
      max_tokens: 150,
      response_format: { type: 'json_object' },
    });
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toMatchObject({
      model: 'configured-groq-answer',
      max_tokens: 150,
      stream: true,
    });
  });

  it('uses the same OpenAI-compatible implementation for OpenRouter', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: 'answer' } }],
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const gateway = createOpenRouterGateway({
      model: 'configured-openrouter-model',
      apiKey: 'secret',
      baseUrl: 'https://openrouter.example/api/v1',
    });

    await expect(gateway.chat({
      messages: [{ role: 'user', content: 'hello' }],
    })).resolves.toBe('answer');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://openrouter.example/api/v1/chat/completions',
      expect.any(Object),
    );
  });

  it('checks Ollama health and requests structured output from the chat API', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        models: [{ name: 'configured-ollama-model' }],
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        message: { content: 'OK' },
        total_duration: 2_000_000,
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        message: { content: '{"intent":"MOVIE_FACT"}' },
      }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const gateway = createOllamaGateway({
      model: 'configured-ollama-model',
      baseUrl: 'http://ollama.example',
      plannerTimeoutMs: 25_000,
      answerTimeoutMs: 90_000,
      readinessTimeoutMs: 100_000,
      keepAlive: '15m',
      contextLength: 8_192,
    });

    await gateway.initialize();
    await expect(gateway.structuredChat({
      messages: [{ role: 'user', content: 'hello' }],
    })).resolves.toBe('{"intent":"MOVIE_FACT"}');
    expect(fetchMock.mock.calls[0]?.[0]).toBe('http://ollama.example/api/tags');
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toMatchObject({
      model: 'configured-ollama-model',
      stream: false,
      keep_alive: '15m',
      options: { num_ctx: 8_192, num_predict: 2 },
    });
    expect(JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body))).toMatchObject({
      model: 'configured-ollama-model',
      keep_alive: '15m',
      options: { num_ctx: 8_192 },
      format: {
        type: 'object',
        required: [
          'answer',
          'mentionedMovieIds',
          'recommendedMovieIds',
          'citations',
          'confidence',
        ],
      },
    });
  });

  it('uses the Ollama planner schema and configured planner timeout path', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      message: { content: '{"intent":"GENERAL_CHAT"}' },
      prompt_eval_count: 20,
      eval_count: 4,
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const gateway = createOllamaGateway({
      model: 'planner-model',
      baseUrl: 'http://ollama.example',
      plannerTimeoutMs: 45_000,
    });

    await expect(gateway.jsonChat({
      messages: [{ role: 'user', content: 'hello' }],
      maxTokens: 500,
      timeoutMs: 1,
    })).resolves.toMatchObject({
      content: '{"intent":"GENERAL_CHAT"}',
      usage: { promptTokens: 20, completionTokens: 4, totalTokens: 24 },
    });
    const requestBody = JSON.parse(
      String(fetchMock.mock.calls[0]?.[1]?.body),
    ) as {
      model: string;
      stream: boolean;
      options: Record<string, unknown>;
      format: { type: string; required: string[] };
    };
    expect(requestBody).toMatchObject({
      model: 'planner-model',
      stream: false,
      options: { temperature: 0, num_predict: 500 },
      format: { type: 'object' },
    });
    expect(requestBody.format.required).toEqual(expect.arrayContaining([
      'intent',
      'requestedEntities',
      'rewrittenQuery',
    ]));
  });

  it('fails readiness when the configured Ollama model is not installed', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ models: [{ name: 'another-model' }] }), { status: 200 }),
    ));
    const gateway = createOllamaGateway({
      model: 'missing-model',
      baseUrl: 'http://localhost:11434',
    });

    await expect(gateway.initialize()).rejects.toThrow(
      'Ollama model "missing-model" is not installed',
    );
  });

  it('reports a friendly error when Ollama is unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    const gateway = createOllamaGateway({
      model: 'configured-ollama-model',
      baseUrl: 'http://localhost:11434',
    });

    await expect(gateway.initialize()).rejects.toThrow(
      'Ollama server is not running.\nStart it using:\n\nollama serve',
    );
  });

  it('maps chat messages to the Gemini API', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: '{"result":"ok"}' }] } }],
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const gateway = createGeminiGateway({
      model: 'configured-gemini-model',
      apiKey: 'secret',
    });

    await expect(gateway.structuredChat({
      messages: [
        { role: 'system', content: 'system' },
        { role: 'user', content: 'hello' },
      ],
    })).resolves.toBe('{"result":"ok"}');
    expect(String(fetchMock.mock.calls[0]?.[0]))
      .toContain('/models/configured-gemini-model:generateContent?key=secret');
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({
      systemInstruction: { parts: [{ text: 'system' }] },
      generationConfig: { responseMimeType: 'application/json' },
    });
  });
});
