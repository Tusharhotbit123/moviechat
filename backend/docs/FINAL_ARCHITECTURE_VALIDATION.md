# MovieChat production remediation validation

Validated on **2026-08-03** from the implementation and the local PostgreSQL,
Redis, Transformers.js, pgvector, Ollama, and Groq verification stacks.

## Outcome

All P0, P1, and P2 remediation items in the production audit are implemented.
The production answer provider is Groq with `llama-3.1-8b-instant`. Emotion classification remains a
required ONNX stage and is propagated into prompt assembly.

## Production chat path

```mermaid
sequenceDiagram
  participant Client
  participant API as Express/SSE controller
  participant Service as ConversationService
  participant Pipeline as Conversation pipeline
  participant Redis
  participant PG as PostgreSQL
  participant Analysis as Deterministic + ONNX analysis
  participant Retrieval as Exact + pgvector + FTS/BM25
  participant LLM as Groq Llama 3.3 70B

  Client->>API: authenticated stream request
  API->>Service: request
  Service->>Redis: acquire/renew conversation turn lock
  Service->>PG: validate ownership and load state/history
  Service->>Pipeline: execute turn
  Pipeline->>Analysis: preprocess, resolve memory, intent + emotion + entities
  Analysis->>Analysis: schema-validated deterministic plan
  Analysis->>Retrieval: executable plan + canonical IDs + SQL constraints
  Retrieval->>PG: exact/vector/keyword queries
  Retrieval->>Retrieval: weighted fusion, deduplication, deterministic rerank
  Pipeline->>Pipeline: context/token budget + prompt
  Pipeline->>LLM: configured answer request
  LLM-->>Pipeline: generated response
  Pipeline->>Pipeline: response post-processing + state reduction
  Pipeline-->>Service: turn outcome
  Service->>PG: atomic user message + assistant response + state
  Service-->>API: SSE-domain events
  API-->>Client: SSE response
  Service->>Redis: ownership-checked release
```

## Implemented remediation

- The future grounding policy is preserved under `services/chat/generation` but is
  not wired into the production pipeline. Current response behavior is unchanged.
- SSE and persistence use the same assembled bytes. Backpressure, heartbeat,
  cancellation, stable terminal events, and aborted/failed state transitions
  are covered.
- Conversation state stores canonical identities, recommendations,
  comparisons, topics, fencing versions, and interruption status.
- The deterministic plan is schema-validated and executed. Section operations
  constrain exact, vector, and keyword retrieval consistently.
- Canonical movie IDs scope every retriever. Weighted fusion, deterministic
  deduplication, comparison-friendly exact limits, and confidence calibration
  replace the previous competing implementations.
- Every supported constraint is pushed into PostgreSQL before ranking: genre,
  year/range, language, studio, relationship, mood, runtime, count, franchise,
  director, actor, and rating. Unsupported constraints are rejected.
- Entity resolution now validates titles against the catalog, respects roles,
  reports genuine ambiguity, handles aliases and bounded typo matching, and
  prevents ordinary phrases from becoming titles.
- Context carries canonical IDs/titles, preserves rank, truncates oversized
  chunks, and uses the generation tokenizer with a configurable 1,600-token
  default budget.
- Native 384-dimensional MiniLM embeddings replace 384-to-1536 padding. The
  corpus was re-indexed and the HNSW expression statistics migration applied.
- Embedding and persistence are batched. MediaWiki uses bounded concurrency
  without process-global request serialization.
- BullMQ retry/final-state semantics, reconciliation, cleanup, health checks,
  typed job submission, staged CSV storage, and deployment independence are
  implemented.
- Redis locks use renewal, ownership checks, fencing, and lock-loss abort.
  Redis operations and database queries have bounded timeout/pool policies.
- Sessions are created transactionally. Rate limiting and expensive-route
  concurrency are Redis-backed. Admin mutations are audited.
- Prompt data is serialized behind an explicit untrusted-data boundary.
  Production logs redact conversation text, prompts, responses, and tokens.
- Startup readiness, graceful shutdown, active-stream draining, and worker/API
  timing are aligned.
- Known high-severity production dependency advisories are eliminated.

## Verification

| Check | Result |
| --- | --- |
| TypeScript | Pass |
| ESLint (`--max-warnings=0`) | Pass |
| Production build | Pass |
| Tests | **261 passed in 37 files** |
| Production dependency audit | **No known vulnerabilities** |
| Native embedding corpus | **21,433 / 21,433 chunks at 384D** |
| Retrieval quality | Recall@1 85.7%, Recall@3/5 100%, MRR 0.9048 |
| Warm embedding latency | 2.12 ms mean |
| Warm semantic search latency | 10.35 ms mean |
| HNSW plan after optimizer statistics | 6.3 ms (from 894.9 ms sequential plan) |

The smoke suite covered summaries, factual follow-ups, themes, recommendations,
recommendation follow-ups, comparisons, topic switches, pronouns, unknown
titles, unsupported claims, budget/plot/ending sections, constrained discovery,
franchise aliases, spelling correction, people/character lookup,
clarification, and mixed intents. Groq exposed and drove fixes for title/year
collisions, comparison-only constraints, latest-topic selection, franchise
aliases, typo resolution, dirty duplicate person identities, and mixed-intent
parsing. A final Groq 70B filmography generation was rate-limited and timed out;
this remains an external provider capacity consideration handled by bounded
retries and timeouts.

## Generation benchmark

Three isolated warm runs at an 80-token completion limit:

| Model | TTFT | Total generation | Throughput | Prompt / completion |
| --- | ---: | ---: | ---: | ---: |
| `qwen2.5:1.5b` (previous local) | 185.46 ms | 3,244.81 ms | 26.15 tok/s | 32 / 80 |
| `qwen2.5:0.5b` (previous) | 199.97 ms | 1,575.58 ms | 58.20 tok/s | 32 / 80 |

A warm full local RAG request measured 15.28 ms retrieval, 2,082 ms visible
TTFT, 17,813 ms generation, 17.34 tokens/s, 2,712 prompt tokens, 304
completion tokens, and 18,090 ms end-to-end latency before the context budget
was reduced from 4,000 to 1,600 tokens. The streaming/persistence byte-identity
invariant passed.

## Remaining limitations

- Latency and response quality remain hardware- and model-dependent; the local
  1.5B model is intentionally slower than the former 0.5B model for complete
  responses but produced a slightly better isolated TTFT.
- Catalog quality still depends on ingestion metadata. Franchise matching uses
  canonical collection data and a title-prefix fallback for legacy rows whose
  collection field is empty.
- External Groq verification is subject to provider TPM/rate limits and is not
  part of the production runtime.

No roadmap component was removed merely because utilization was incomplete.
The ONNX emotion classifier, workers, evaluation tools, and public APIs remain
active and intentionally integrated.
