import {
  isProviderHttpError,
  providerHttpError,
} from './gateway-errors.js';
import { logger } from '@/logger';

const RETRIES = 2;

export interface LlmRequestDiagnostics {
  provider: string;
  model: string;
  operation: 'planner' | 'answer' | 'health';
  promptTokenEstimate: number;
  completionTokenLimit?: number;
}

const delay = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

export const request = async (
  url: string,
  init: RequestInit,
  timeoutMs = 30_000,
  diagnostics?: LlmRequestDiagnostics,
): Promise<Response> => {
  const startedAt = performance.now();
  let retryCount = 0;
  for (let attempt = 0; attempt <= RETRIES; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    timeout.unref();
    try {
      const response = await fetch(url, { ...init, signal: controller.signal });
      if (response.ok) return response;
      const body = (await response.text()).slice(0, 2_000);
      const error = providerHttpError(
        `HTTP ${response.status}${body ? `: ${body}` : ''}`,
        response.status,
      );
      if (attempt < RETRIES && (response.status === 429 || response.status >= 500)) {
        retryCount += 1;
        await delay(250 * 2 ** attempt);
        continue;
      }
      throw error;
    } catch (error) {
      const timedOut = error instanceof DOMException && error.name === 'AbortError';
      const normalized = timedOut
        ? providerHttpError('request timed out', undefined, true)
        : error;
      if (attempt < RETRIES && !isProviderHttpError(normalized)) {
        retryCount += 1;
        await delay(250 * 2 ** attempt);
        continue;
      }
      throw normalized;
    } finally {
      clearTimeout(timeout);
      if (diagnostics && (attempt === RETRIES || retryCount === attempt)) {
        logger.info(
          {
            ...diagnostics,
            timeoutMs,
            latencyMs: Math.round(performance.now() - startedAt),
            retryCount,
          },
          'LLM provider request completed',
        );
      }
    }
  }

  throw providerHttpError('request failed');
};

export const estimatePromptTokens = (
  messages: Array<{ content: string }>,
): number => Math.ceil(
  messages.reduce((characters, message) => characters + message.content.length, 0) / 4,
);

export const parseSse = async function* (response: Response): AsyncIterable<string> {
  if (!response.body) throw providerHttpError('streaming response has no body');
  const reader = response.body.getReader() as ReadableStreamDefaultReader<Uint8Array>;
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data && data !== '[DONE]') yield data;
    }
    if (done) break;
  }

  if (buffer.startsWith('data:')) {
    const data = buffer.slice(5).trim();
    if (data && data !== '[DONE]') yield data;
  }
};

export const parseNdjson = async function* (response: Response): AsyncIterable<unknown> {
  if (!response.body) throw providerHttpError('streaming response has no body');
  const reader = response.body.getReader() as ReadableStreamDefaultReader<Uint8Array>;
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines.filter(Boolean)) yield JSON.parse(line) as unknown;
    if (done) break;
  }

  if (buffer.trim()) yield JSON.parse(buffer) as unknown;
};
