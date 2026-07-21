import { afterEach, describe, expect, it, vi } from 'vitest';
import { SearXNGSearchProvider } from '@/services/search';

const validResponse = {
  results: [
    {
      title: 'Interstellar - Wikipedia',
      url: 'https://en.wikipedia.org/wiki/Interstellar_(film)',
      content: '  Interstellar is a 2014 epic science fiction film.  ',
      engine: 'wikipedia',
    },
    {
      title: 'No useful extract',
      url: 'https://example.com/empty',
      content: null,
      engines: ['google'],
    },
  ],
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('SearXNGSearchProvider', () => {
  it('calls the JSON endpoint and maps validated results', async () => {
    const fetchMock = vi.fn(
      async (_input: Parameters<typeof fetch>[0]) =>
        new Response(JSON.stringify(validResponse), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(SearXNGSearchProvider.search(' interstellar ')).resolves.toEqual([
      {
        title: 'Interstellar - Wikipedia',
        url: 'https://en.wikipedia.org/wiki/Interstellar_(film)',
        snippet: 'Interstellar is a 2014 epic science fiction film.',
        engine: 'wikipedia',
      },
    ]);
    const requested = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(requested.origin).toBe('https://searx.be');
    expect(requested.pathname).toBe('/search');
    expect(requested.searchParams.get('q')).toBe('interstellar');
    expect(requested.searchParams.get('format')).toBe('json');
  });

  it('retries retryable HTTP failures', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify(validResponse), { status: 200 }),
      );
    vi.stubGlobal('fetch', fetchMock);

    await expect(SearXNGSearchProvider.search('Interstellar')).resolves.toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('rejects malformed provider responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ results: [{ title: 42, url: 'invalid' }] }), {
            status: 200,
          }),
      ),
    );

    await expect(SearXNGSearchProvider.search('Interstellar')).rejects.toThrow(
      'invalid response',
    );
  });
});
