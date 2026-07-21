import { z } from 'zod';
import { env } from '@/config/env.js';
import type { SearchProvider, SearchResult } from '@/interfaces/search';
import { logger } from '@/logger';

const responseSchema = z
  .object({
    results: z
      .array(
        z
          .object({
            title: z.string().trim().min(1),
            url: z.string().url(),
            content: z.string().nullish(),
            engine: z.string().trim().min(1).optional(),
            engines: z.array(z.string()).optional(),
          })
          .passthrough(),
      )
      .default([]),
  })
  .passthrough();

export const SearXNGSearchProvider: SearchProvider = {
  async search(query: string): Promise<SearchResult[]> {
    const normalized = query.trim().slice(0, 500);
    if (!normalized) return [];
    const url = new URL('/search', env.SEARXNG_BASE_URL);
    url.searchParams.set('q', normalized);
    url.searchParams.set('format', 'json');
    const engines = env.SEARXNG_ENGINES.split(',')
      .map((engine) => engine.trim())
      .filter(Boolean);
    if (engines.length) url.searchParams.set('engines', engines.join(','));

    let lastError: unknown;
    for (let attempt = 0; attempt <= env.SEARXNG_RETRIES; attempt += 1) {
      const started = performance.now();
      try {
        const response = await fetch(url, {
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(env.SEARXNG_TIMEOUT_MS),
        });
        if (!response.ok) {
          const error = new Error(`SearXNG returned HTTP ${response.status}`);
          if (!retryableStatus(response.status) || attempt === env.SEARXNG_RETRIES)
            throw error;
          lastError = error;
          logger.warn(
            { attempt: attempt + 1, status: response.status, url: url.origin },
            'SearXNG search request will be retried',
          );
        } else {
          const parsed = responseSchema.safeParse(await response.json());
          if (!parsed.success) {
            logger.error(
              { issues: parsed.error.issues, url: url.origin },
              'SearXNG returned an invalid response',
            );
            throw new Error('SearXNG returned an invalid response');
          }
          const results = parsed.data.results
            .filter((result) => result.content?.trim())
            .slice(0, env.SEARXNG_MAX_RESULTS)
            .map((result): SearchResult => ({
              title: result.title,
              url: result.url,
              snippet: result.content!.replace(/\s+/g, ' ').trim(),
              engine: result.engine ?? result.engines?.[0] ?? 'unknown',
            }));
          logger.info(
            {
              latencyMs: Math.round(performance.now() - started),
              resultCount: results.length,
              engines: engines.length ? engines : undefined,
              url: url.origin,
            },
            'SearXNG search completed',
          );

          return results;
        }
      } catch (error) {
        lastError = error;
        const canRetry = attempt < env.SEARXNG_RETRIES && isRetryableError(error);
        if (!canRetry) {
          logger.error(
            { error, attempts: attempt + 1, url: url.origin },
            'SearXNG search failed',
          );
          throw error instanceof Error ? error : new Error('SearXNG search failed');
        }
        logger.warn(
          { error, attempt: attempt + 1, url: url.origin },
          'SearXNG search request will be retried',
        );
      }
      await retryDelay(attempt);
    }

    logger.error({ error: lastError, url: url.origin }, 'SearXNG search failed');
    throw new Error('SearXNG search failed');
  },
};

const retryableStatus = (status: number) =>
  status === 408 || status === 425 || status === 429 || status >= 500;

const isRetryableError = (error: unknown) =>
  error instanceof TypeError ||
  (error instanceof DOMException && error.name === 'TimeoutError') ||
  (error instanceof Error &&
    /^SearXNG returned HTTP (?:408|425|429|5\d\d)$/.test(error.message));

const retryDelay = async (attempt: number) =>
  new Promise<void>((resolve) =>
    setTimeout(resolve, Math.min(250 * 2 ** attempt, 1_000)),
  );
