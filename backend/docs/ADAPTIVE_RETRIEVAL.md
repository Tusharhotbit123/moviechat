# Adaptive Retrieval Engine

MovieChat retrieves grounded context from persisted PostgreSQL knowledge chunks using the unified query plan.

## Flow

1. `QueryUnderstandingService` applies deterministic local heuristics, then invokes the lightweight Groq JSON planner when planning is still needed.
2. The resulting Zod-validated `QueryPlan` supplies the rewritten query, intent, entities, section, filters, and retrieval strategy.
3. `AdaptiveRetrievalService` maps the plan to the retrieval contract and runs `LocalKnowledgeProvider` with `rewrittenQuery`.
4. `ContextMergerService` ranks, deduplicates, truncates, and merges persisted results before the grounded response prompt is built.

Provider failures are isolated: the engine logs the failure and continues with context already collected. The retrieval trace records intent, providers called, final confidence, and the stopping layer.

## Provider contract

Providers implement `RetrievalProvider` and return:

- provider and layer
- confidence, freshness, and relevance
- structured data
- compressed text chunks
- citations

External retrieval-provider registration is currently disabled so grounded answers remain closed over persisted Wikipedia chunks.

## Configuration

TMDB uses `TMDB_API_TOKEN` and `TMDB_BASE_URL`. SearXNG defaults to `https://searx.be`; set `SEARXNG_BASE_URL` to switch to a self-hosted instance. `SEARXNG_ENGINES`, `SEARXNG_TIMEOUT_MS`, `SEARXNG_MAX_RESULTS`, and `SEARXNG_RETRIES` control engine selection, latency, context size, and retry behavior.

SearXNG results use short relevant result extracts only; full webpages are never copied into the model prompt.
