import { describe, expect, it } from 'vitest';
import { parseEnvironment } from '@/config/env.js';
import { OPENROUTER_LLAMA_MODEL } from '@/interfaces/llm';

const configuration = (overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
  ...process.env,
  ANSWER_PROVIDER: 'ollama',
  ANSWER_MODEL: 'answer-model',
  GROQ_API_KEY: '',
  GEMINI_API_KEY: '',
  OPENROUTER_API_KEY: '',
  ...overrides,
});

describe('LLM environment configuration', () => {
  it('does not require remote API keys for an Ollama-only configuration', () => {
    expect(parseEnvironment(configuration())).toMatchObject({
      ANSWER_PROVIDER: 'ollama',
      OLLAMA_ANSWER_TIMEOUT_MS: 120_000,
      OLLAMA_HEALTH_TIMEOUT_MS: 5_000,
      OLLAMA_READINESS_TIMEOUT_MS: 120_000,
      OLLAMA_KEEP_ALIVE: '5m',
    });
  });

  it('accepts provider-specific Ollama runtime configuration', () => {
    expect(
      parseEnvironment(
        configuration({
          OLLAMA_ANSWER_TIMEOUT_MS: '180000',
          OLLAMA_HEALTH_TIMEOUT_MS: '7000',
          OLLAMA_READINESS_TIMEOUT_MS: '240000',
          OLLAMA_KEEP_ALIVE: '30m',
          OLLAMA_CONTEXT_LENGTH: '8192',
        }),
      ),
    ).toMatchObject({
      OLLAMA_ANSWER_TIMEOUT_MS: 180_000,
      OLLAMA_HEALTH_TIMEOUT_MS: 7_000,
      OLLAMA_READINESS_TIMEOUT_MS: 240_000,
      OLLAMA_KEEP_ALIVE: '30m',
      OLLAMA_CONTEXT_LENGTH: 8_192,
    });
  });

  it('requires only the credentials used by configured providers', () => {
    expect(() =>
      parseEnvironment(
        configuration({
          ANSWER_PROVIDER: 'groq',
          GROQ_API_KEY: '',
        }),
      ),
    ).toThrow('GROQ_API_KEY is required when answer provider is groq');
    expect(
      parseEnvironment(
        configuration({
          ANSWER_PROVIDER: 'groq',
          GROQ_API_KEY: 'configured',
        }),
      ).GEMINI_API_KEY,
    ).toBeUndefined();
  });

  it('rejects unsupported providers with a descriptive startup error', () => {
    expect(() =>
      parseEnvironment(
        configuration({
          ANSWER_PROVIDER: 'unsupported',
        }),
      ),
    ).toThrow(/Invalid environment: ANSWER_PROVIDER:/);
  });

  it('requires the OpenRouter key and exact Llama 3.1 8B model only when selected', () => {
    expect(() =>
      parseEnvironment(configuration({
        ANSWER_PROVIDER: 'openrouter',
        ANSWER_MODEL: OPENROUTER_LLAMA_MODEL,
        OPENROUTER_API_KEY: '',
      })),
    ).toThrow('OPENROUTER_API_KEY is required when answer provider is openrouter');
    expect(() =>
      parseEnvironment(configuration({
        ANSWER_PROVIDER: 'openrouter',
        ANSWER_MODEL: 'meta-llama/a-different-model',
        OPENROUTER_API_KEY: 'configured',
      })),
    ).toThrow(`OpenRouter answer model must be ${OPENROUTER_LLAMA_MODEL}`);
    expect(
      parseEnvironment(configuration({
        ANSWER_PROVIDER: 'openrouter',
        ANSWER_MODEL: OPENROUTER_LLAMA_MODEL,
        OPENROUTER_API_KEY: 'configured',
      })),
    ).toMatchObject({
      ANSWER_PROVIDER: 'openrouter',
      ANSWER_MODEL: OPENROUTER_LLAMA_MODEL,
      OPENROUTER_API_KEY: 'configured',
      OPENROUTER_BASE_URL: 'https://openrouter.ai/api/v1',
    });
  });

  it('provides local offline query-analysis model paths', () => {
    expect(
      parseEnvironment(
        configuration({
          MODEL_ROOT: './offline-models',
          INTENT_MODEL_PATH: 'intent-v2',
          EMOTION_MODEL_PATH: 'emotion-v2',
        }),
      ),
    ).toMatchObject({
      MODEL_ROOT: './offline-models',
      INTENT_MODEL_PATH: 'intent-v2',
      EMOTION_MODEL_PATH: 'emotion-v2',
    });
  });

  it('parses ordered configurable intent confidence thresholds', () => {
    expect(
      parseEnvironment(
        configuration({
          INTENT_HIGH_CONFIDENCE: '0.8',
          INTENT_MEDIUM_CONFIDENCE: '0.5',
          INTENT_LOW_CONFIDENCE: '0.2',
        }),
      ),
    ).toMatchObject({
      INTENT_HIGH_CONFIDENCE: 0.8,
      INTENT_MEDIUM_CONFIDENCE: 0.5,
      INTENT_LOW_CONFIDENCE: 0.2,
    });
    expect(() =>
      parseEnvironment(
        configuration({
          INTENT_HIGH_CONFIDENCE: '0.4',
          INTENT_MEDIUM_CONFIDENCE: '0.5',
          INTENT_LOW_CONFIDENCE: '0.2',
        }),
      ),
    ).toThrow('Intent confidence thresholds must satisfy LOW < MEDIUM < HIGH');
  });

  it('configures structured file logging by default', () => {
    const values = configuration();
    delete values.LOG_FILE_ENABLED;
    delete values.LOG_FILE_PATH;

    expect(parseEnvironment(values)).toMatchObject({
      LOG_FILE_ENABLED: true,
      LOG_FILE_PATH: './logs/conversations.log',
    });
    expect(
      parseEnvironment(
        configuration({
          LOG_FILE_ENABLED: 'false',
          LOG_FILE_PATH: './logs/custom.jsonl',
        }),
      ),
    ).toMatchObject({
      LOG_FILE_ENABLED: false,
      LOG_FILE_PATH: './logs/custom.jsonl',
    });
  });

  it('configures readable request-cycle-only container logging', () => {
    expect(
      parseEnvironment(
        configuration({
          LOG_PRETTY: 'true',
          LOG_REQUEST_CYCLE_ONLY: 'true',
        }),
      ),
    ).toMatchObject({
      LOG_PRETTY: true,
      LOG_REQUEST_CYCLE_ONLY: true,
    });
  });
});
