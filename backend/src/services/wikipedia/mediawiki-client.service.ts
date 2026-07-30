import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { env, prisma } from '@/config';
import { logger } from '@/logger';

type ApiValue = Record<string, unknown>;

export class MediaWikiClient {
  private static tail: Promise<void> = Promise.resolve();
  private static readonly inFlight = new Map<string, Promise<ApiValue>>();
  private static fetcher: typeof fetch = fetch;
  private static apiUrl = env.MEDIAWIKI_API_URL;
  private static logSink: ((message: string) => Promise<void>) | undefined;

  /** Test seam; production uses the configured API URL and global fetch. */
  static configure(fetcher: typeof fetch, apiUrl = env.MEDIAWIKI_API_URL): void {
    MediaWikiClient.fetcher = fetcher;
    MediaWikiClient.apiUrl = apiUrl;
  }

  static setLogSink(sink?: (message: string) => Promise<void>): void {
    MediaWikiClient.logSink = sink;
  }

  static get(params: Record<string, string | number>): Promise<ApiValue> {
    const url = new URL(MediaWikiClient.apiUrl);
    for (const [key, value] of Object.entries({
      action: 'query',
      format: 'json',
      formatversion: 2,
      maxlag: env.MEDIAWIKI_MAXLAG,
      ...params,
    }))
      url.searchParams.set(key, String(value));
    const key = createHash('sha256').update(url.toString()).digest('hex');
    const existing = MediaWikiClient.inFlight.get(key);
    if (existing) return existing;
    const request = MediaWikiClient.enqueue(() => MediaWikiClient.request(url, key));
    MediaWikiClient.inFlight.set(key, request);
    void request.then(
      () => {
        MediaWikiClient.inFlight.delete(key);
      },
      () => {
        MediaWikiClient.inFlight.delete(key);
      },
    );

    return request;
  }

  private static enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = MediaWikiClient.tail.then(operation, operation);
    MediaWikiClient.tail = result.then(
      () => undefined,
      () => undefined,
    );

    return result;
  }

  private static async request(url: URL, cacheKey: string): Promise<ApiValue> {
    const cached = await prisma.mediaWikiApiCache.findUnique({
      where: { key: cacheKey },
    });
    if (cached && cached.expiresAt > new Date()) return cached.response as ApiValue;
    for (let attempt = 0; attempt <= env.MEDIAWIKI_MAX_RETRIES; attempt++) {
      try {
        const response = await MediaWikiClient.fetcher(url, {
          method: 'GET',
          headers: {
            'User-Agent': env.MEDIAWIKI_USER_AGENT,
            Accept: 'application/json',
            'Accept-Encoding': 'gzip',
          },
          signal: AbortSignal.timeout(env.MEDIAWIKI_REQUEST_TIMEOUT_MS),
        });
        const retryAfter = response.headers.get('retry-after');
        if (response.status === 429 || response.status === 503) {
          await MediaWikiClient.logSink?.(
            `MediaWiki HTTP ${response.status}; honoring Retry-After and retrying`,
          );
          if (attempt === env.MEDIAWIKI_MAX_RETRIES)
            throw new Error(`MediaWiki returned HTTP ${response.status}`);
          await MediaWikiClient.backoff(attempt, retryAfter);
          continue;
        }
        if (!response.ok) throw new Error(`MediaWiki returned HTTP ${response.status}`);
        const body = (await response.json()) as ApiValue;
        if (
          body.error &&
          typeof body.error === 'object' &&
          (body.error as ApiValue).code === 'maxlag'
        ) {
          await MediaWikiClient.logSink?.(
            'MediaWiki maxlag response; backing off before retry',
          );
          if (attempt === env.MEDIAWIKI_MAX_RETRIES)
            throw new Error('MediaWiki remained lagged');
          await MediaWikiClient.backoff(attempt, retryAfter);
          continue;
        }
        const cacheBody = body as Prisma.InputJsonObject;
        await prisma.mediaWikiApiCache.upsert({
          where: { key: cacheKey },
          create: {
            key: cacheKey,
            response: cacheBody,
            expiresAt: new Date(Date.now() + env.MEDIAWIKI_CACHE_TTL_SECONDS * 1000),
          },
          update: {
            response: cacheBody,
            expiresAt: new Date(Date.now() + env.MEDIAWIKI_CACHE_TTL_SECONDS * 1000),
          },
        });

        return body;
      } catch (error) {
        if (attempt === env.MEDIAWIKI_MAX_RETRIES) throw error;
        logger.warn(
          { attempt: attempt + 1, url: url.toString(), error },
          'Retrying MediaWiki request',
        );
        await MediaWikiClient.logSink?.(
          `MediaWiki request failed (attempt ${attempt + 1}): ${error instanceof Error ? error.message : 'unknown error'}`,
        );
        await MediaWikiClient.backoff(attempt);
      }
    }
    throw new Error('MediaWiki request failed');
  }

  private static async backoff(
    attempt: number,
    retryAfter?: string | null,
  ): Promise<void> {
    const headerMs =
      retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : 0;
    const delay = Math.max(
      headerMs,
      env.MEDIAWIKI_BACKOFF_MS * 2 ** attempt + Math.random() * 250,
    );
    logger.warn({ attempt: attempt + 1, delay }, 'MediaWiki backoff');
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
}
