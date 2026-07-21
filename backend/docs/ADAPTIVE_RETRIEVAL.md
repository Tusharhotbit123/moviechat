# Adaptive Retrieval Engine

MovieChat retrieves context incrementally. Every chat request starts with local PostgreSQL hybrid search and stops as soon as the result is sufficient for the classified intent.

## Flow

1. `IntentClassifierService` classifies the request without making a network call.
2. `AdaptiveRetrievalService` runs Layer 1 (`LocalKnowledgeProvider`).
3. A knowledge request stops when merged confidence is at least `0.85`.
4. Metadata requests, deep research, or insufficient local results add Layer 2 (`TmdbProvider`).
5. Live/deep requests, or context still below `0.90`, add Layer 3 (`SearxngProvider`).
6. Explicit supported asset requests use Layer 4 (`TmdbAssetsProvider`).
7. `ContextMergerService` ranks, deduplicates, truncates, and merges the provider results before the prompt is built.

Provider failures are isolated: the engine logs the failure and continues with context already collected. The retrieval trace records intent, providers called, final confidence, and the stopping layer.

## Provider contract

Providers implement `RetrievalProvider` and return:

- provider and layer
- confidence, freshness, and relevance
- structured data
- compressed text chunks
- citations

Register another provider with `AdaptiveRetrievalService.register(provider)`. The engine orders it by layer, so adding a provider does not require changing orchestration code.

## Configuration

TMDB uses `TMDB_API_TOKEN` and `TMDB_BASE_URL`. SearXNG defaults to `https://searx.be`; set `SEARXNG_BASE_URL` to switch to a self-hosted instance. `SEARXNG_ENGINES`, `SEARXNG_TIMEOUT_MS`, `SEARXNG_MAX_RESULTS`, and `SEARXNG_RETRIES` control engine selection, latency, context size, and retry behavior.

SearXNG results use short relevant result extracts only; full webpages are never copied into the model prompt.
