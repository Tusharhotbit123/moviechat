# Retrieval Engine

The Retrieval Engine is the third query-pipeline stage. It accepts a
`CanonicalQuery` and compact `QueryAnalysisResult`, and returns only:

```ts
{
  (strategy, chunks, retrievalTimeMs, totalChunks, confidence);
}
```

Each returned chunk contains `id`, `score`, `source`, optional `section`, and
unaltered `text`. Embeddings, SQL, repository metadata, component scores, and
reranker internals never cross the engine boundary.

## Plugins

All retrieval sources implement the `Retriever` interface. The default registry
contains:

- `pgvector` for `SEMANTIC` and `HYBRID`
- `bm25` for `KEYWORD` and `HYBRID`
- `exact-entity` for `EXACT_ENTITY` and `HYBRID`
- `conversation-memory` for `MEMORY`

The memory plugin is intentionally empty until a conversation-scoped memory
provider is injected; it never reads global or cross-user state. Additional
retrievers can be supplied through `RetrievalEngineDependencies` without
changing the engine interface.

Selected retrievers execute concurrently. Results then pass through normalized
fusion, content deduplication, deterministic lexical/entity/section reranking,
stable ordering, and top-N limiting. `NONE` executes no retrievers.

The engine does not build context or prompts and never invokes an LLM.

## Debug API

When `NODE_ENV=development` and `DEBUG_API_ENABLED=true`,
`POST /api/debug/retrieve` accepts:

```json
{ "query": "Tell me about Arrival", "topK": 8 }
```

It returns only the selected strategy, retriever names, number of chunks,
elapsed time, and confidence.
