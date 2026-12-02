# MovieChat architecture feasibility audit

**Branch:** `refactor/next-and-firebase` at `e0bf2e56` · **Date:** 2026-12-01 · **Scope:** audit only; no source, dependency, config or infrastructure changes were made.

**How to read this report.** Each finding is labelled:

- **[V] Verified:** confirmed against the source code, the local database, or a measurement taken during this audit. File references point at `backend/…`.
- **[D] Documented:** taken from official vendor documentation. The URL is given and the docs were read on 2026-12-01. Items the vendor docs did not confirm are marked **UNVERIFIED**.
- **[A] Assumption:** a reasoned estimate that has not been measured.
- **[R] Recommendation.**

---

## 1. Executive summary

1. **The proposed split works on Vercel Hobby only with changes. As the code stands today, it does not.** Neither half can be deployed to Vercel Hobby without code changes:
   - **Chat:** the Express chat service has an unbounded worst-case latency of about 480 s, above Hobby's hard 300 s cap. Its ONNX runtime dependency is larger than the 250 MB function bundle limit.
   - **Ingestion:** it is built as an in-process, fire-and-forget background job, which serverless functions cannot run reliably.
2. **Chat is feasible on Hobby** if four things change:
   - one end-to-end deadline of 280 s or less, with heartbeats on the stream;
   - the CUDA/TensorRT ONNX binaries are excluded from the bundle;
   - the browser calls the chat function directly, never through a Next.js `rewrite`, which has a 120 s cap;
   - real streaming replaces the current buffered JSON response.

   The observed 126 s maximum fits under 300 s, but nothing in the code enforces it.
3. **Ingestion is feasible on Hobby only as many short, resumable steps** (one movie, or a few, per invocation, each well under 300 s), with the job state in Postgres. A "start a job and let it run" design will be killed at 300 s. `waitUntil` and `after()` share the same 300 s. One live run took about 3.4 s per uncached movie [V], so the per-step work fits easily. The design is the problem, not the speed.
4. **The free data tier is the tightest constraint, not Vercel:**
   - the database is **498 MB** [V];
   - **Supabase Free (500 MB) is infeasible** today;
   - **Neon Free (1 GB) fits** with about 2× headroom;
   - about 130 MB or more can be reclaimed: an `infobox` copy is stored on every chunk, and the MediaWiki cache takes 98 MB.
5. **Completely free does not mean reliable.** Each model provider's free tier can end a valid request:
   - Groq: 8K tokens per minute on gpt-oss;
   - Cloudflare: 10k neurons a day, then a hard stop;
   - Sarvam: a one-time ₹100 credit, then HTTP 402.

   Hobby also **pauses every deployment** when a quota is exceeded, and **forbids commercial use**. Treat the "fully free" architecture as viable for a non-commercial prototype or demo. It is not viable for a service with an availability promise.
6. **Recommended simplest architecture** (section 3):
   - one Next.js app on Vercel Hobby (UI, admin, ingestion steps, auth, conversations);
   - one Express chat function on Vercel Hobby, called directly by the browser over a streamed response;
   - one Neon Free Postgres for everything (catalog, chunks, graph, jobs and conversations);
   - **no Redis, no BullMQ, no Firestore, no queue service.**

   Ingestion runs as DB-backed per-movie steps, driven by the admin page; Vercel Workflows is the upgrade path. A GitHub Actions batch run is the fallback for bulk loads.

---

## 2. Current architecture, from the source

### 2.1 Repository layout [V]

| Path | What it is | State |
|---|---|---|
| `backend/` | Express 5 + TypeScript. One public route `POST /api/chat`, plus `/health/live` and `/health/ready` (`src/app.ts`) | Active, the refactor target |
| `backend/src/services/chat/` | Agentic RAG pipeline: preprocess → retrieve → prompt → LLM → optional second pass → grounding → optional DB operation → postprocess → citations | Active |
| `backend/src/services/ingestion/` | Wikipedia ETL: CSV manifest → resolve → fetch (MediaWiki) → extract → chunk → embed (local ONNX) → persist; job records and logs | Code is active, but **no HTTP route exposes it** |
| `backend/src/repositories/` | `MovieChunkRepository` (pgvector search, section reads) and `MovieMetadataRepository.lookup` (`match`, `node` graph read, `query`) | Active |
| `backend/drizzle/` | Drizzle schema (13 tables), migrations (0000 baseline, 0001 legacy drop) and the migrator | Active as of `e0bf2e56` |
| `backend/src/config/llm/llm.client.ts` | One OpenAI-compatible client for Groq, Sarvam and Cloudflare Workers AI | Active |
| `backend/models/` | `Xenova/all-MiniLM-L6-v2` q8 (23 MB, used); `intent/` (92 MB, **unused**) | Partly legacy |
| `backend/Dockerfile`, `docker-compose*.yml` | Container deploy: API plus `pgvector/pgvector:pg17` | VPS-style deploy, not Vercel |
| `frontend/` | Vite + React SPA | **Legacy.** Calls `/auth/*`, `/conversations/*`, `/chat/:id/stream` (SSE), none of which exist any more (`frontend/src/api/chat.ts`, `client.ts`) |
| Next.js app | — | **Does not exist yet** |
| Firebase | Planned in `docs/archive/backend-split-review.md` (Firebase Auth, Firestore for conversations) | **Not started.** No Firebase code or dependency |

### 2.2 Refactor status [V]

**Completed:**
- **Backend reduced to the chat service** (`819efaa9`): auth, conversations, TMDB proxy, admin, Redis, BullMQ, the worker and the reranker were removed.
- **Prisma replaced by Drizzle end to end** (`e0bf2e56`):
  - one `pg` pool (`src/config/database.ts`);
  - the old app's 16 unused tables were dropped;
  - one live ingestion was verified (Paddington 2: job COMPLETED, 37 chunks, every embedding and `search_vector` filled by the trigger).
- **Graph-shaped `lookup({ kind: 'node', id, depth })`** over movies, people and genres (`movie-metadata.repository.ts`).
- **Provider-neutral LLM client** with `profile()` and `standardize()`.

**Incomplete:**
- **Next.js app:** not started. The frontend is the legacy SPA, so the user flow is broken end to end today.
- **Ingestion move:** the code still lives in the Express backend, with no route; it was run only via scripts.
- **Agentic tool loop** (`docs/plans/graph-lookup-plan.md` steps 1–5): not wired. The model still uses custom `<retrieve>` and `<db>` tags and at most one extra pass.
- **Chat streaming:** the backend returns one JSON body after the whole pipeline finishes (`chat.controller.ts`). The old SSE contract is gone.
- **Auth on the chat service:** none. Only an in-memory rate limit protects it (`rate-limit.middleware.ts`, 120 requests/min per instance).

**Legacy and dead code still present:**
- `models/intent` (92 MB) and the `PipelineTrace.classifier` trace method; no classifier runs any more.
- `docs/archive/api-reference.md` and `docs/guides/ingesting-movies.md` describe the removed API and the Redis worker.
- The default `CORS_ORIGINS` hard-codes `*.hotbit.tusharsharma.me` (`src/config/env.ts`).
- The `?schema=` stripping in `database.ts` is a Prisma URL leftover.
- Unused indexes, with 0 scans [V]: `people_name_trgm_idx`, `movie_aliases_alias_trgm_idx`, `movies_collection_trgm_idx`.
- The full-text `search_vector` column and GIN index are **filled on every write but never read by current code**. BM25 runs in JavaScript over the vector candidates instead (`retrieval.service.ts`).

### 2.3 Dependencies between parts [V]

```
                 ┌──────────────── Postgres (pgvector, pg_trgm) ────────────────┐
                 │ movies, people, genres, awards + join tables  (graph nodes/edges)│
                 │ knowledge_documents, knowledge_chunks (vector(384), tsvector)    │
                 │ ingestion_jobs, ingestion_job_logs, mediawiki_api_cache          │
                 └───────▲──────────────────────────▲───────────────────────────────┘
                         │ writes                    │ reads
   Ingestion ────────────┘                           └──────────── Chat
   MediaWiki API → extract → chunk                    match (in-memory title index, 5-min TTL)
   → LocalEmbeddingService (MiniLM q8) ──── same model, same fingerprint ──── query embedding
   → persist (one transaction)                        HNSW search + lead/section reads
                                                      graph node reads → prompt → LLM (Groq/Sarvam/CF)
```

The key coupling is **`LocalEmbeddingService.fingerprint` (`Xenova/all-MiniLM-L6-v2@384+ctx2`)**:
- chat filters chunks with `metadata->>'embeddingModel' = fingerprint` (`movie-chunk.repository.ts`);
- if ingestion (in Next.js) and chat (in Express) ever embed with different models, dtypes or text templates, **retrieval silently returns nothing**;
- today one class serves both, and splitting them into two deployables duplicates it.

### 2.4 Chat request flow, as built [V]

`ChatPipeline.run` (`src/services/chat/chat-pipeline.service.ts`):

1. **Preprocess:** pure string work, rejects queries over 10,000 characters.
2. **Retrieve** (`RetrievalService.retrieve`):
   - entity match runs against an in-process index of all movies, aliases and **all 4,841 people**, reloaded every 5 min per process;
   - the query is embedded with local ONNX;
   - one global HNSW search (24 rows), plus, per matched movie (up to 3), one scoped HNSW search (32 rows) and one lead read (4 rows), plus an optional section read;
   - each HNSW search runs inside a transaction (`SET LOCAL hnsw.iterative_scan`);
   - BM25 rerank in JavaScript.
3. **Prompt:** graph `node` reads at depth 2 for up to 3 fact movies, then for up to 6 related movies. **Each node read runs about 4–5 queries** (movie, then genres and credits in parallel, then related, …), so this is **about 30–45 queries per pass**.
4. **Generate:** `LLMGenerationEngine` tries the main endpoint, then the fallback. **Each call can run up to 120 s** (`TIMEOUT_MS`, `llm.client.ts`).
5. **Second pass:** if the reply contains `<retrieve movie=… section=…>`, steps 2–4 run again.
6. **Ground and DB operation:** a `<db>` block runs a catalog query.
7. **Postprocess and citations:** one JSON `TurnOutcome` is returned. **Nothing is streamed.**

**Worst-case wall time today [V, from the code]:**
- 2 passes × (main 120 s + fallback 120 s) ≈ **480 s plus the database time**;
- with no fallback configured, 2 × 120 s ≈ **240 s plus the database time**.

**Measured [V]** (`docs/archive/architecture-report.md`, 92-case smoke run on Sarvam): p50 11.9 s, p95 47.5 s, **max 126 s**.

### 2.5 Ingestion flow, as built [V]

`IngestionJobService.start` (`ingestion-job.service.ts`):

1. It parses the CSV, reconciles active jobs, inserts the job and a log entry in one transaction, and relies on a partial unique index that allows **one active job**.
2. It then **`void IngestionJobService.run(...)`**: the job runs in the background in the same process, and the HTTP caller has already returned.
3. Process-local state:
   - an in-memory `running` Set;
   - `MediaWikiGateway`'s in-memory serial queue (`tail`) and `inFlight` de-duplication;
   - a pause loop that polls the database every 1 s.
4. On restart, `reconcileActiveJobs` marks every active job that isn't in `running` as FAILED.
5. Per movie: resolve, then fetch (MediaWiki with a DB cache), extract, chunk, embed (local ONNX), and persist in one transaction. Persist upserts the movie, deletes and reinserts the links, upserts the document, and deletes and reinserts the chunks.

**This design assumes one long-lived process.** On serverless:
- the work after the response has no guaranteed lifetime beyond the function's limit;
- the `running` Set is empty in every new instance, so a second instance would wrongly mark a live job FAILED;
- MediaWiki serialization doesn't hold across instances.

---

## 3. Proposed architecture

### 3.1 Target (simplest, no VPS) [R]

```
Browser
  │  HTTPS
  ├──────────────► Next.js on Vercel Hobby (one project)
  │                 • UI, admin pages
  │                 • Route handlers: auth, conversations, ingestion steps, job status
  │                 • Drizzle (shared schema package)  ──────────────┐
  │                                                                   │
  └──(direct fetch, streamed, signed token)──► Express chat on Vercel Hobby (second project, one Function)
                    • POST /api/chat → ReadableStream (status / heartbeat / answer / sources / done)
                    • MiniLM q8 query embedding (onnxruntime-node CPU only)
                    • Drizzle reads ─────────────────────────────────┤
                    • Groq / Sarvam / Cloudflare (OpenAI-compatible)  │
                                                                      ▼
                                              Neon Free Postgres (pgvector, pg_trgm), pooled URL
                                              catalog graph · chunks · jobs · conversations
```

**Deliberately absent:** Redis, BullMQ, workers, Firestore, Vercel Queues and any third-party job runner.

**Why there are two Vercel projects and not one:**
- the chat function carries the ONNX runtime and long LLM waits, and keeping it separate keeps the Next.js bundle small;
- separate projects get separate deployments (Hobby quotas are per account, so this does **not** double the quota [A]);
- if simplicity matters more than isolation, the chat pipeline can run as a Next.js route handler in the same project. That is equally feasible, and the dedicated Express service becomes optional.

### 3.2 Ingestion design for Hobby [R]

1. **Start:** the admin uploads a CSV (well under 4.5 MB) to `POST /api/ingest/jobs`. The handler parses it and stores one job row plus **one row per movie (pending)**, then returns.
2. **Step:**
   - `POST /api/ingest/jobs/:id/step` claims the next pending movie with `SELECT … FOR UPDATE SKIP LOCKED`;
   - it runs resolve → fetch → extract → chunk → embed → persist for **that one movie**;
   - it marks the row done or failed (with its attempt count) and returns the progress;
   - target ≤ 60 s per step and set `maxDuration = 300`.
3. **Driver:** the admin page calls `step` in a loop while it is open. That's the simplest option, with no extra service. Pause means stop calling; cancel is a flag. Progress is the job row.
4. **Unattended runs** (optional): use **Vercel Workflows** with one step per movie (available on Hobby; each step ≤ 300 s; 10k steps per run; 50k events/month included [D]). Do not use BullMQ, which needs a persistent worker and burns Redis commands while idle [D].
5. **Bulk backfill** (hundreds to thousands of movies): run the same step function from a **GitHub Actions** job or locally (`pnpm ingest movies.csv`) against Neon. No 300 s cap applies there. GitHub Actions minute quotas are **UNVERIFIED** in this audit; check before relying on them.

---

## 4. End-to-end execution flows

### 4.1 Chat turn (target)

```
Browser ──POST /api/chat {query, history} + Bearer token──► Chat Function (Express on Vercel)
   │                                                   │ t=0  open stream, send `status:accepted`
   │◄──── heartbeat every 10 s ────────────────────────│      deadline = now + 280 s (AbortSignal)
   │                                                   │ preprocess (ms)
   │                                                   │ match (in-memory index; cold: 2 queries)
   │                                                   │ embed query (MiniLM q8: ~0.2 s cold, ~3 ms warm [V])
   │                                                   │ HNSW + lead reads (≤ 7 tx) ───► Neon (pooled)
   │                                                   │ graph node reads (target: 1 query/node)
   │                                                   │ LLM call, timeout = min(120 s, deadline − now − 15 s)
   │                                                   │ [optional tool call / second pass, same budget]
   │◄──── answer, sources, done ───────────────────────│ grounding, citations
   │ (Next.js route persists the turn to Postgres after `done`)
```

### 4.2 Ingestion (target)

```
Admin page ── upload CSV ──► Next.js /api/ingest/jobs ──► INSERT job + N movie rows (pending)
    │
    └─ loop: POST /api/ingest/jobs/:id/step ──► claim 1 row (SKIP LOCKED)
              │                                   ├─ MediaWiki (cache in Postgres, UA + maxlag)
              │                                   ├─ extract + chunk
              │                                   ├─ embed (same MiniLM q8 + fingerprint as chat)
              │                                   └─ one transaction: movie, links, document, chunks
              ◄── {done, failed, remaining} ──────┘   (≤ 60 s typical; hard cap 300 s)
```

---

## 5. Vercel Hobby compatibility matrix

| Component | Hobby verdict | Blocking limit | Required change |
|---|---|---|---|
| Next.js UI and admin | ✅ Compatible | — | Build it (doesn't exist yet) |
| Next.js auth and conversations API | ✅ Compatible | 4.5 MB request body [D¹] | Store conversations in Postgres (§8) |
| Chat as a Vercel Function (Express zero-config [D⁸]) | ⚠️ Compatible after changes | 300 s max duration, streaming included [D¹]; 250 MB bundle [D¹] | End-to-end deadline; exclude CUDA/TensorRT `.so` files; export the app instead of `listen()` (`src/server.ts`) |
| Chat reached via Next.js `rewrites` | ❌ Unsafe | **120 s** external rewrite timeout, all plans [D⁶] | Browser calls the chat function directly (CORS plus token) |
| Chat streaming (SSE / ReadableStream) | ⚠️ After changes | Duration still capped at 300 s [D¹]; idle connections may drop, so Vercel advises heartbeat data [D²] | Implement streaming; heartbeats; disable `compression()` for the stream (it buffers) |
| Local ONNX embedding in a Function | ⚠️ After changes | `onnxruntime-node` Linux x64 ships `libonnxruntime_providers_cuda.so` at **315 MB** [V] | Exclude the GPU provider files from the trace, or use "large functions" (beta, 5 GB [D¹]) |
| Ingestion "fire and forget" (`void run()`) | ❌ Incompatible | 300 s; `waitUntil` and `after()` share the same timeout [D³] | Per-movie steps (§3.2) |
| Ingestion pause/resume via in-memory state | ❌ Incompatible | Instances are ephemeral; state isn't shared | State in Postgres only |
| BullMQ + Redis worker | ❌ Not viable | Needs a persistent worker; idle polling burns Upstash Free's 500K commands/month [D⁹] | Don't reintroduce it |
| Vercel Cron for ingestion | ❌ Not useful | Hobby: once a day, ±59 min [D⁴] | Admin-driven steps or Workflows |
| Vercel Workflows | ✅ Option | Step ≤ 300 s; 10k steps per run; 50k events/month [D⁵] | Optional upgrade path for unattended runs |
| Vercel Queues | ⚠️ Beta | Consumer is a Function (300 s) [D⁷] | Not needed |
| Vercel Daemons | ⚠️ Beta, quota-bound | No inbound HTTP; about 9 days/month at 2 GiB on Hobby quota [D¹⁰] | Not recommended |
| Edge runtime for chat | ❌ | No native modules, no filesystem; 1 MB code [D¹¹] | Stay on the Node runtime |
| Migrations at deploy | ⚠️ | No container start hook (`RUN_MIGRATIONS` in the `Dockerfile` doesn't apply) | Run `pnpm db:migrate` from CI or locally against Neon's direct URL |
| In-memory rate limit | ⚠️ Ineffective | Per instance, reset on cold start | Rate-limit by user in Postgres, or rely on auth |

**Footnotes:**
1. https://vercel.com/docs/functions/limitations
2. https://vercel.com/docs/functions/configuring-functions/duration
3. https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package
4. https://vercel.com/docs/cron-jobs/usage-and-pricing
5. https://vercel.com/docs/workflows/pricing
6. https://vercel.com/docs/limits
7. https://vercel.com/docs/queues/pricing
8. https://vercel.com/docs/frameworks/backend/express
9. https://upstash.com/docs/redis/integrations/bullmq
10. https://vercel.com/docs/daemons/limits
11. https://vercel.com/docs/functions/runtimes/edge

---

## 6. Timeout and resource-limit analysis

### 6.1 Hobby limits that matter [D]

| Limit | Value | Source |
|---|---|---|
| Max duration (Fluid Compute, the default for new projects) | 300 s default and max; cannot be raised on Hobby | https://vercel.com/docs/functions/limitations |
| Streaming | Counts toward the duration | same |
| Memory / CPU | 2 GB / 1 vCPU, fixed | https://vercel.com/docs/functions/configuring-functions/memory |
| Request body | 4.5 MB | https://vercel.com/docs/functions/limitations |
| Bundle | 250 MB uncompressed (large functions beta: 5 GB) | same |
| `/tmp` | 500 MB, not persistent | https://vercel.com/docs/functions/runtimes |
| External rewrite timeout | 120 s | https://vercel.com/docs/limits |
| Timeout response | 504 `FUNCTION_INVOCATION_TIMEOUT` | https://vercel.com/docs/functions/limitations |

### 6.2 Chat: where a valid request can be cut off [V code, D limits]

| # | Scenario | Path in the code | Result on Hobby |
|---|---|---|---|
| C1 | Main LLM is slow (Sarvam with reasoning) and reaches the 120 s timeout, then the fallback also takes 120 s+, then a second pass is requested | `llm.client.ts` `TIMEOUT_MS = 120_000`; `llm-generation.service.ts` loop; `chat-pipeline.service.ts` second `answer()` | Up to **480 s → 504 at 300 s**. The client gets no answer. |
| C2 | One normal pass of about 126 s (the observed max), proxied through a Next.js `rewrite` | — | **Killed at 120 s** (`ROUTER_EXTERNAL_TARGET_ERROR`) |
| C3 | A Next.js route handler awaits the chat function (server-to-server) | — | Both functions run concurrently, so **2× the memory GB-hours**. Both are capped at 300 s, so it works but is wasteful. |
| C4 | Long silent wait with no bytes sent (the current JSON response) | `chat.controller.ts` replies only at the end | Idle intermediaries may drop the connection before 126 s. Vercel recommends heartbeat data [D²]. |
| C5 | Groq 8K TPM: two passes with about 2–4K-token prompts plus history | `estimatedTokens` in prompt assembly | **429** → fallback → wall time grows; with no fallback, `GENERATION_FAILURE` (503) |
| C6 | Cloudflare's 10k neurons/day used up | — | Hard error until 00:00 UTC [D: https://developers.cloudflare.com/workers-ai/platform/pricing/] |
| C7 | Sarvam's free credit used up | — | 402 [D: https://docs.sarvam.ai/api/getting-started/ratelimits] |
| C8 | Cold start: Function cold, Neon scaled to zero after 5 min idle, plus the in-memory title index reload | `movie-metadata.repository.ts` cache; Neon autosuspend [D: https://neon.com/pricing] | Adds roughly 1–5 s [A]. Not fatal alone. |
| C9 | Hobby quota exceeded | — | **Every deployment returns 503 `DEPLOYMENT_PAUSED`** until the period resets or support acts [D: https://vercel.com/docs/plans/hobby] |

**The fix for C1–C4:** one deadline per turn.
- `deadline = start + 280 s`, passed as an `AbortSignal` through retrieval, the database and every LLM call;
- each LLM timeout = `min(120 s, deadline − now − margin)`;
- skip the fallback and the second pass when the time left is under about 30 s, and answer with what the turn already has;
- stream a heartbeat every 10–15 s.

The 126 s observed max then sits well inside the budget, and a pathological turn ends cleanly instead of being killed.

### 6.3 Ingestion

- **Measured [V]:** one uncached movie (Paddington 2) went resolve → persist in **3.4 s** locally: 37 chunks, embedding included.
- **Rate limit [D]:** Wikimedia allows **200 requests/min** for unauthenticated clients that send a compliant User-Agent, and **10 requests/min** without one (https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits). The etiquette page asks for serial requests and `maxlag` (https://www.mediawiki.org/wiki/API:Etiquette).
- **Backoff [V]:** `MediaWikiGateway.backoff` waits `max(Retry-After, BACKOFF_MS × 2^attempt)` for up to `MEDIAWIKI_MAX_RETRIES` attempts. A single unlucky movie can therefore wait minutes. **A step must check its own time budget** before retrying and give the movie back to the queue rather than exceed 300 s.
- **Throughput:** per-movie steps of about 5–15 s give roughly 4–12 movies/min, limited by Wikimedia etiquette more than by Vercel. 600 movies take about 1–2.5 h of an open admin tab, or one GitHub Actions run [A].
- **Memory [V]:** the embedding process measured **161 MB RSS** after loading MiniLM, well under 2 GB.

### 6.4 Monthly quotas: what a usage level costs [D limits, A usage]

Hobby includes per month (https://vercel.com/docs/plans/hobby):
- 1M invocations
- 4 h of Active CPU
- 360 GB-h of provisioned memory
- 100 GB of Fast Data Transfer

| Usage | Provisioned memory | Active CPU |
|---|---|---|
| One chat turn at p50 (11.9 s × 2 GB) | ≈ 0.0066 GB-h → about 54k turns/month before pause | Mostly I/O wait (LLM), which doesn't count. Embedding plus BM25 is about 0.05–0.2 s CPU [A], so 70k–280k turns |
| One chat turn at p95 (47.5 s) | ≈ 0.026 GB-h → about 13.6k turns/month | — |
| One turn at 126 s | ≈ 0.07 GB-h → about 5k turns/month | — |
| Fluid Compute in-instance concurrency | Shares one instance's memory across concurrent turns, so real use is lower [D: https://vercel.com/docs/fluid-compute] | — |

**Verdict:** for a demo or prototype (hundreds to low thousands of turns a month), Hobby's quotas are not the binding constraint. The LLM free tiers are.

---

## 7. Database and retrieval assessment

### 7.1 Drizzle migration [V]

**Done and verified:**
- **Schema:** hand-maintained (`drizzle/schema.ts`) and matches the live database; `drizzle-kit generate` reports no changes.
- **Fresh DB:** a fresh migration builds a schema identical to dev.
- **Data:** intact (636 movies, 34,818 chunks after the test ingestion).
- **Write path:** ingestion now goes through Drizzle; one live run succeeded.

**Risks and gaps:**
1. **Custom SQL lives only in `0000_baseline.sql`:** the extensions, the `search_vector` trigger and function, and `CREATE STATISTICS`. Drizzle doesn't model them, so a future `drizzle-kit generate` won't know about them. Any rebuild from the schema alone loses the trigger. [R] Add a comment in `schema.ts` and keep these in hand-written migrations.
2. **Migrations at deploy:** the Dockerfile's `RUN_MIGRATIONS` has no equivalent on Vercel. [R] Run `pnpm db:migrate` against Neon's **direct (unpooled)** URL from CI or locally; never from a function cold start.
3. **Shared schema:** the schema lives in `backend/drizzle/`. When ingestion moves to Next.js, both apps need the **same** schema and the same embedding fingerprint. [R] Use a pnpm workspace package (e.g. `packages/db`: schema, migrations, `LocalEmbeddingService`). Don't copy them.
4. **`pg.Pool({ max: 10 })` per instance** (`config/database.ts`). Under Fluid Compute, many instances × 10 connections can exhaust direct connections. Neon allows about 105 usable at 0.25 CU, and its PgBouncer pooler allows up to 10,000 clients (https://neon.com/docs/connect/connection-pooling). [R] Use the **pooled** URL, `max` of 3–5, and Vercel's `attachDatabasePool` (https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package).
5. **`SET LOCAL hnsw.iterative_scan` inside a transaction** (`movie-chunk.repository.ts`) is safe with PgBouncer transaction pooling, because the setting is transaction-scoped [A, standard PgBouncer semantics]. It is **not** possible over Neon's HTTP driver without its transaction API, so keep `node-postgres` over TCP.

### 7.2 The "graph" approach [V]

**What it is:**
- a property graph modelled relationally: nodes are `movies`, `people`, `genres` and `awards`; edges are `movie_people(role)`, `movie_genres` and `movie_awards`;
- it is read **level by level in application code** (`lookup({ kind: 'node', depth })`);
- no Apache AGE, no recursive CTEs, no materialized views.

**Assessment:**
- **Fit:** right for the question set (credits, filmographies, genres, "related"). Plain Postgres runs it everywhere, Neon included. Adding AGE or a graph database would add a service for no accuracy gain at this scale (636 movies, 4.8k people) [R].
- **Cost: query count.** A depth-2 movie node is about 4–5 round trips, and the prompt builder reads up to 9 nodes, so **about 40 queries per pass, about 80 per two-pass turn**. Against local Docker this costs little. Against Neon over the network, at about 1–2 ms in the same region [A] or 20–80 ms across regions [A], it adds about 0.1–6 s per turn. [R] Collapse each node read into **one query** (`json_agg` subqueries, or one recursive CTE per depth). Put Vercel and Neon in the **same region**.
- **Agentic loop:** the planned loop (`docs/plans/graph-lookup-plan.md`) multiplies LLM calls per turn, up to 3 tool calls. That collides directly with Groq's 8K TPM and the 300 s budget. The deadline in §6.2 is a precondition for that loop.

### 7.3 pgvector and full-text search [V]

| Mechanism | State | Used by chat? |
|---|---|---|
| HNSW `vector_cosine_ops` on `knowledge_chunks.embedding` (101 MB) | Healthy, 3,389 scans | Yes: global and per-movie candidates |
| `search_vector` tsvector plus GIN (21 MB) and its trigger | Filled on every insert | **No.** BM25 is computed in JavaScript over about 24–120 candidates |
| Trigram GIN on `movies.title` | 588 scans | Indirectly (`ilike` in `query`) |
| Trigram GIN on people, aliases, collection | **0 scans** | No |
| Entity match | In-memory index of all titles, aliases and people per process, 5-min TTL | Yes. Each cold instance reloads about 5.5k rows |

[R] Pick one keyword path. Either:
- **(a)** drop `search_vector`, its trigger and its index (saves about 26 MB of column data plus 21 MB of index, and per-write cost); or
- **(b)** move BM25 into SQL (`ts_rank_cd` / `websearch_to_tsquery`) as a true hybrid candidate generator. That catches keyword-only hits the vector search misses, the classic hybrid-retrieval gain.

**(b) is the quality option. (a) is the simplicity option.** Don't keep both half-built.

### 7.4 Storage against free tiers [V sizes, D tiers]

| Object | Size |
|---|---|
| **Whole database** | **498 MB** |
| `knowledge_chunks` (heap, TOAST and indexes) | 382 MB |
| → HNSW index | 101 MB |
| → average `metadata` per chunk | **1,367 bytes**, more than the content itself (567 B). Every chunk carries a full copy of the movie's `infobox`, plus 14 other keys |
| `mediawiki_api_cache` | 98 MB |

| Tier | Storage | Fits 498 MB? |
|---|---|---|
| **Supabase Free** | 500 MB; pauses after 1 week idle (https://supabase.com/pricing) | ❌ No: at the cap today, and writes fail with any growth |
| **Neon Free** | 1 GB per project; 100 CU-h/month; scale to zero after 5 min (https://neon.com/pricing, https://neon.com/docs/introduction/plans) | ✅ Yes, about 2× headroom |
| **Prisma Postgres Free** | 2 GB, but **200k operations/month** (https://www.prisma.io/pricing) | ⚠️ Storage yes. Operations: about 80 queries per turn → about 2.5k turns/month, before ingestion |

[R] Reclaim space before migrating to a hosted database:
- remove `infobox` from chunk metadata (it already lives on `knowledge_documents.metadata`): about 30–45 MB of TOAST [A];
- truncate or prune the MediaWiki cache, or exclude it from the hosted database: 98 MB;
- drop the unused trigram indexes;
- decide on `search_vector` per §7.3.

Together that brings the database to about 300–350 MB [A].

### 7.5 Can ingestion and chat share one database? [V]

**Yes:**
- Ingestion writes one movie per transaction. MVCC means chat reads see the old chunks until commit, with no torn reads (`persistence.service.ts`).
- The single-active-job partial unique index prevents concurrent jobs.

**Watch for:**
- HNSW insert cost during bulk loads, which competes for Neon's CPU (autoscale up to 2 CU on Free [D]);
- connection pressure (use the pooler);
- Neon's 100 CU-hours/month: bulk re-embedding plus chat traffic must fit. Keep bulk backfills infrequent.

---

## 8. Infrastructure and cost assessment

### 8.1 What each piece needs

| Service | Needed? | Persistent process? | Free tier (official) | What breaks it |
|---|---|---|---|---|
| Vercel Hobby (Next.js plus chat) | Yes | No | 1M invocations, 4 h Active CPU, 360 GB-h, 100 GB transfer/month. **Over quota → paused, not billed.** **Non-commercial use only** (ToS §4) | Quota pause; commercial use; 300 s cap |
| Neon Postgres | Yes | No (scales to zero) | 1 GB, 100 CU-h/month, 5 GB egress | Storage over 1 GB → writes fail; compute exhausted → suspended |
| Groq | One of the LLMs | No | gpt-oss-120b: 30 RPM, 1K RPD, **8K TPM**, 200K TPD (https://console.groq.com/docs/rate-limits). Labelling between free and developer tiers is **UNVERIFIED** | 429s on 2-pass or agentic turns |
| Sarvam | One of the LLMs | No | ₹100 one-time credit; 50–60 RPM (https://docs.sarvam.ai/api/getting-started/ratelimits). Some docs pages conflict: **UNVERIFIED** | 402 when the credit runs out. **Not a sustainable free tier.** |
| Cloudflare Workers AI | One of the LLMs (optional embeddings) | No | 10k neurons/day, hard stop; about 49k output tokens/day on llama-3.3-70b-fp8-fast | Daily exhaustion. Already observed in this project. |
| Redis / Upstash | **No** (removed) | — | 500K commands/month; BullMQ polling burns it while idle [D] | Don't reintroduce |
| Queues / workers | **No** | — | — | — |
| Firebase Auth and Firestore | Planned, not built | No | Free-tier figures **UNVERIFIED** in this audit | Adds a second database and SDK for data Postgres already holds |
| Embeddings | Local ONNX in the function | No | — | Bundle size (§5) |
| Wikipedia API | Yes (ingestion) | No | 200 RPM with a compliant UA | Generic UA → 10 RPM or 403 |

### 8.2 Persistent processes [V]

- **After the target changes: none.**
- **Today:** the Express server (`server.ts` `listen()`) and the in-process ingestion runner assume one long-lived process; so do the Docker and compose deploys. Both must change, as described in §5.
- **BullMQ or any worker:** no. It can't run reliably without an always-on process. Vercel Daemons can host workers (beta, about 9 days/month at 2 GiB on Hobby quota) but they can't receive HTTP, and they are pointless once ingestion is step-based.

### 8.3 Free-tier verdict

- **Infrastructure cost:** $0 is achievable (Vercel Hobby, Neon Free, local embeddings, Groq free).
- **Reliability:** not achievable for free. The binding limits are:
  - **LLM free quotas:** Groq's 8K TPM and 1K RPD; Cloudflare's daily stop; Sarvam's credit, which runs out;
  - **Vercel's all-or-nothing pause** on quota breach;
  - **Neon's autosuspend** cold starts.
- **Legal:** Hobby is personal and non-commercial only (https://vercel.com/legal/terms). If MovieChat is run on behalf of an organization or for commercial purposes, Hobby is the wrong plan regardless of technical fit. That is a policy decision outside this audit.
- **Features that would need Pro**, flagged and not recommended:
  - more than 300 s duration;
  - configurable memory;
  - 20 MiB request bodies;
  - sub-daily cron.

  The target design avoids all of them.

---

## 9. Risks and trade-offs

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Chat turn over 300 s (slow LLM, fallback, second pass, agentic loop) | Medium | Answer lost (504) | End-to-end deadline; skip the fallback or second pass when time is short |
| Proxying chat through a Next.js `rewrite` | High if done by habit | Every turn over 120 s fails | Direct browser → chat-function calls |
| ONNX bundle over 250 MB | Certain without exclusion | Deploy fails | Exclude the CUDA/TensorRT provider files; or the large-functions beta; or a remote embedding API (needs a full re-embed) |
| Embedding drift between the Next.js ingestion and the Express chat | Medium after the split | Silent zero-recall retrieval | One shared package for the embedder and fingerprint; a startup check that compares the fingerprint with the database |
| Ingestion killed mid-movie | High with the current design | Half-written job state | Per-movie transactional steps (already transactional per movie); claim with SKIP LOCKED; retry counter |
| `reconcileActiveJobs` marking a live job FAILED from another instance | High on serverless | Jobs fail spuriously | Remove the in-memory `running` reconciliation; use heartbeat timestamps in the database |
| Free LLM quotas | High | 429, 402, daily stop | Two providers configured; a degrade message; cap the agentic loop |
| Hobby pause on quota breach | Low at demo scale | Whole site down | Usage alerts; keep the chat function lean |
| Supabase or another 500 MB tier | Certain at the current size | Writes fail | Neon; reclaim storage (§7.4) |
| Firestore plus Postgres split for conversations | — | Two databases, two SDKs, more auth plumbing | Keep conversations in Postgres |
| Prompt growth (history is client-supplied and only budget-trimmed) | Medium | TPM 429s, latency | Server-side history cap, already partly in `recentHistory` |

**The main trade-offs:**
- **Two deployables or one:** a dedicated Express chat function isolates the ONNX bundle and long waits. A single Next.js app is fewer moving parts. On Hobby both work. A single app is simpler unless the chat service must stay framework-independent.
- **Local or remote embeddings:**
  - local: free, about 3 ms warm, but a heavy bundle;
  - remote (e.g. Cloudflare `bge-small-en-v1.5`, 384-dim, 1,841 neurons per 1M tokens [D]): a tiny bundle, but it draws on the same daily neuron budget and **requires re-embedding all 34,818 chunks**. Keep local.
- **Admin-driven steps or Workflows:** steps are the simplest and have no new service, but need an open tab. Workflows are unattended but beta, with event quotas.

---

## 10. Recommended changes, by priority

**P0: blockers for any Vercel deployment**

1. **End-to-end chat deadline** (`chat-pipeline.service.ts`, `llm-generation.service.ts`, `llm.client.ts`). One `AbortSignal` with a budget of 280 s or less; per-call timeout = `min(120 s, remaining − margin)`; no fallback or second pass when the time left is short.
2. **Stream the chat response** (`chat.controller.ts`). Send `status` immediately, a heartbeat every 10–15 s, then `answer`, `sources` and `done`. Exclude the route from `compression()`.
3. **The browser calls the chat function directly.** No Next.js `rewrites` (the 120 s cap). Add a signed-token check on the chat service (Firebase ID token, Auth.js JWT or an HMAC from Next.js), replacing the per-instance rate limit as the main protection.
4. **Make the chat bundle fit.** Keep `onnxruntime-node` CPU only by excluding `libonnxruntime_providers_cuda.so` and `…tensorrt.so` and the non-Linux binaries. Include `models/Xenova/all-MiniLM-L6-v2`. Delete `models/intent` (92 MB, unused).
5. **Serverless entry point.** Export the Express app for Vercel. Move `validateConfiguration` and the logging out of the `listen()` bootstrap (`server.ts`).
6. **Redesign ingestion as resumable per-movie steps** (§3.2). Remove `void run()`, the in-memory `running` Set and the 1 s pause polling. Add a time-budget check around the MediaWiki retries.

**P1: database and correctness**

7. **Neon Free with the pooled URL.** `max` of 3–5 per instance, `attachDatabasePool`, and the same region as the Vercel functions. Migrations run from CI or locally against the direct URL.
8. **Reclaim storage:**
   - remove `infobox` from chunk metadata;
   - prune or exclude `mediawiki_api_cache`;
   - drop the 3 trigram indexes with no scans.
9. **Shared `packages/db`** (Drizzle schema, migrations, embedder, fingerprint) used by both Next.js and the chat service. Add a startup check that the database has chunks with the current fingerprint.
10. **Fix the infobox `*` bullet bug.** Found during this audit's ingestion test: `wikipedia-movie.mapper.ts:158–164` (`split`) keeps the leading `*`, so 3,379 `people` rows start with "* ", along with countries and languages. It pollutes match and prompt facts. Fix it, then re-ingest or run a one-off `UPDATE`.
11. **Collapse graph node reads to one query per node**, removing about 80 round trips per turn.

**P2: simplification and quality**

12. **Decide on full-text search:** SQL hybrid retrieval (quality) or drop `search_vector` and its trigger (simplicity). See §7.3.
13. **Keep conversations in Postgres**, not Firestore. One database, one ORM. If Firebase Auth is kept, use it only for identity.
14. **Agentic tool loop** (`docs/plans/graph-lookup-plan.md`), only after P0.1. Cap it at 3 tool calls, inside the deadline. Budget the tokens per turn against Groq's 8K TPM.
15. **Remove the leftovers:**
    - the legacy `frontend/` once Next.js replaces it;
    - the outdated `docs/archive/api-reference.md` and `docs/guides/ingesting-movies.md`;
    - `PipelineTrace.classifier`;
    - the hard-coded `CORS_ORIGINS` default;
    - the `?schema=` stripping;
    - the Docker and compose files, if no non-Vercel deploy is kept.
16. **Bulk backfill path:** a CLI that loops over the same step function, for GitHub Actions or local runs against Neon.

**Not recommended:**
- Vercel Pro;
- reintroducing Redis or BullMQ;
- Vercel Daemons for ingestion;
- a separate graph database;
- Supabase Free at the current data size;
- relying on Sarvam's one-time credit as the main LLM.

---

### Appendix A: measurements taken for this audit [V]

| Measurement | Result |
|---|---|
| Database size | 498 MB (PostgreSQL 17.10) |
| `knowledge_chunks` | 34,818 rows |
| Average bytes per chunk | content 567 · metadata 1,367 · embedding 1,540 · `search_vector` 757 |
| Index sizes | HNSW 101 MB · FTS GIN 21 MB |
| Index scans | HNSW 3,389 · `movies_title_trgm` 588 · `people`/`aliases`/`collection` trigram 0 |
| MiniLM q8 cold load (local) | import 61 ms, load 101 ms, first embed 6 ms, warm embed 3 ms, RSS 161 MB |
| `onnxruntime-node` Linux x64 | CUDA provider 315 MB, core library 34 MB |
| `models/` | `intent/` 92 MB (unused) · `Xenova/` 23 MB |
| Live ingestion (Paddington 2) | 3.4 s, 37 chunks, 0 null embeddings or search vectors, job COMPLETED |

### Appendix B: the source documents behind the platform figures

- **Vercel:**
  - https://vercel.com/docs/functions/limitations
  - https://vercel.com/docs/functions/configuring-functions/duration
  - https://vercel.com/docs/plans/hobby
  - https://vercel.com/docs/limits
  - https://vercel.com/docs/frameworks/backend/express
  - https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package
  - https://vercel.com/docs/workflows/pricing
  - https://vercel.com/docs/queues/pricing
  - https://vercel.com/docs/daemons/limits
  - https://vercel.com/docs/cron-jobs/usage-and-pricing
  - https://vercel.com/docs/functions/runtimes/edge
  - https://vercel.com/legal/terms
- **Postgres:**
  - https://neon.com/pricing
  - https://neon.com/docs/introduction/plans
  - https://neon.com/docs/connect/connection-pooling
  - https://neon.com/docs/extensions/pgvector
  - https://supabase.com/pricing
  - https://www.prisma.io/pricing
- **Queues:**
  - https://upstash.com/docs/redis/integrations/bullmq
  - https://upstash.com/docs/qstash/overall/pricing
  - https://www.inngest.com/pricing
  - https://trigger.dev/docs/limits
- **Models:**
  - https://console.groq.com/docs/rate-limits
  - https://docs.sarvam.ai/api/getting-started/ratelimits
  - https://developers.cloudflare.com/workers-ai/platform/pricing/
- **Wikimedia:**
  - https://www.mediawiki.org/wiki/API:Etiquette
  - https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits
  - https://foundation.wikimedia.org/wiki/Policy:User-Agent_policy

The platform figures were collected on 2026-12-01 by a research pass over these official pages. Vercel's pages were read directly. Some Neon, Supabase, queue and model figures came through research subagents and were not re-fetched by the author, and items marked UNVERIFIED were not confirmed by an official page. **Re-check the limits before making a commitment.** Vercel Queues, Workflows, Daemons and large functions are beta features.
