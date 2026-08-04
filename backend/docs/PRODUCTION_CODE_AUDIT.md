# MovieChat Backend Production Architecture and Code Audit

Date: 2026-08-03  
Scope: the current backend working tree (`src`, Prisma schema and migrations,
runtime scripts, tests, Docker configuration, and backend documentation).  
Method: static code and architecture review only. No functional chat scenarios,
live model requests, database mutations, queue jobs, or HTTP workflows were run.

## Executive verdict

**Do not approve this backend for production today.** The implementation builds
and is modular at the source-file level, but several core guarantees described by
the architecture are not actually enforced. Most importantly, unprocessed LLM
output is sent to clients before safety/post-processing, retrieval confidence is
never used as a generation gate, the deterministic plan is not executed, some
prompt templates discard the evidence needed to answer, and conversation state
records the wrong or no movie identities. The result can stream and persist
different answers, answer without adequate evidence, and lose continuity across
turns.

There are also material operational risks: incomplete cancellation, no SSE
backpressure or heartbeat, a Redis lock renewal path that can fail silently,
non-atomic authentication session creation, incomplete worker health and shutdown
handling, in-process-only rate limiting, unauthenticated CPU-heavy search, a
disconnected generic job API, production debug/PII logging defaults, and two
high-severity dependency advisories.

| Score                |       Result |
| -------------------- | -----------: |
| Overall architecture | **4.8 / 10** |
| Code quality         | **5.8 / 10** |
| Production readiness | **2.8 / 10** |
| Production approval  |       **No** |

## Review evidence and limitations

- Reviewed all 224 TypeScript files under `src` (14,832 lines), 33 test files
  (4,965 lines), Prisma schema, 14 migration directories, Dockerfiles/Compose,
  environment schema, scripts, and backend documentation.
- `pnpm typecheck`, `pnpm lint`, and `pnpm build` passed.
- Madge processed 224 files and found no import cycle.
- Knip found one externally invoked file it cannot see, eight groups of unused
  exports, ten unused exported types, two duplicate exports, and an unlisted
  `install` executable used by `dev:services`.
- `pnpm audit --prod` failed with two high-severity advisories:
  `adm-zip <0.6.0` and `sharp <0.35.0`, both through
  `@huggingface/transformers`.
- The worktree was already extensively modified before this review. Conclusions
  describe the implementation present at audit time, not an inferred historical
  baseline.
- Passing static checks establishes type and lint consistency only. Per the audit
  request, tests and functional scenarios were not executed.

## Actual production architecture

### Runtime entry points

| Entry point                         | Production responsibility                                                                                        | Reachability                                                            |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `src/server.ts`                     | Validate ONNX/embedding configuration, connect PostgreSQL and Redis, warm the answer gateway, then start Express | Docker/API and `pnpm start`                                             |
| `src/workers/bullmq/runner.ts`      | Run embedding, Wikipedia ETL, KB transfer, and cleanup queues; reconcile persistent jobs                         | Docker worker and `pnpm worker`                                         |
| `prisma/seed-admin.ts`              | Seed roles, permissions, and optional admin                                                                      | API container entrypoint                                                |
| `src/workers/bullmq/healthcheck.ts` | Worker container health probe                                                                                    | Docker healthcheck; correctly appears unused to an import-only analyzer |
| `src/evaluation/cli.ts`             | Offline deterministic evaluation                                                                                 | Manual/CI script, not request production                                |
| `src/smoke/cli.ts`                  | Live smoke harness                                                                                               | Manual only, not request production                                     |

### Actual chat execution flow

```mermaid
sequenceDiagram
    participant C as Client
    participant E as Express middleware
    participant CC as ConversationController.stream
    participant CM as ConversationService.respond
    participant R as Redis turn lock
    participant DB as PostgreSQL/Prisma
    participant Q as Query analysis (rules + ONNX)
    participant P as TaskPlanner
    participant RET as RetrievalEngine
    participant EMB as MiniLM ONNX
    participant CTX as Context/Prompt assembly
    participant L as Ollama or configured gateway
    participant POST as Post-processing

    C->>E: POST /api/v1/chat/:conversationId/stream
    E->>E: request ID, logging, Helmet, CORS, compression, JSON, rate limit, auth, validation
    E->>CC: validated request
    CC-->>C: SSE headers
    CC->>CM: respond(user, conversation, message, abort signal)
    CM->>R: SET NX renewable conversation lock
    CM->>DB: ownership + state + recent history
    CM->>DB: insert USER message (stand-alone transaction)
    CM-->>C: status: classifying
    CM->>Q: preprocess, resolve memory, rules, intent ONNX, emotion ONNX, entity DB validation
    Q-->>CM: QueryAnalysisResult
    CM->>P: deterministic plan
    P-->>C: intent event
    Note over P,RET: Plan operations are not executed; retrieval uses analysis directly
    CM->>RET: retrieve(query, analysis)
    par selected HYBRID paths
      RET->>EMB: query embedding
      RET->>DB: pgvector search
      RET->>DB: PostgreSQL FTS search
      RET->>DB: exact entity search
    end
    RET->>RET: per-list normalization, max merge, text dedupe, deterministic rerank
    RET-->>C: status: retrieving + sources
    CM->>CTX: retrieval/history context, rank, budget, prompt template
    CM->>L: chat stream
    loop each provider fragment
      L-->>C: token (raw, before post-processing)
    end
    CM->>POST: clean, markdown repair, limited markup filter, citation formatting
    CM->>DB: optimistic state update + final ASSISTANT message in one transaction
    CM-->>C: done
    CM->>R: token-checked lock release
```

The only LLM invocation in the normal chat request is final response generation.
There are no hidden LLM calls in query analysis, planning, retrieval, reranking,
context assembly, or post-processing. Additional LLM calls occur at API startup
(`LLMFactory.initialize` performs a two-token readiness generation) and at the
development-only debug generate route when explicitly enabled.

### Models and neural networks actually used

| Model/component                               | Technology                               | Purpose                                                       | Loaded/executed at                                            |
| --------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------- |
| `Xenova/nli-deberta-v3-xsmall` local artifact | Transformers.js/ONNX, q8                 | Zero-shot intent ranking after deterministic routing evidence | `ModelManager`; `NeuralClassifiers.classifyIntent`            |
| `tanaos-emotion-detection-v1` local artifact  | Transformers.js/ONNX, q8                 | Emotion label/confidence for every analyzed request           | `ModelManager`; `NeuralClassifiers.classifyEmotion`           |
| `Xenova/all-MiniLM-L6-v2`                     | Transformers.js/ONNX, q8, 384D           | Query and ingestion embeddings                                | `LocalEmbeddingService.embed`                                 |
| Configured `ANSWER_MODEL`                     | Groq streaming chat completions          | Final answer generation only                                  | `LLMGenerationEngine` -> `createGroqGateway`                  |
| Optional Ollama/Gemini/OpenRouter model       | Configurable LLM gateway                 | Alternative final answer provider                             | Selected by `ANSWER_PROVIDER`; not an automatic fallback list |
| pgvector HNSW                                 | PostgreSQL extension, not a neural model | Approximate semantic neighbor index                           | `VectorRepository` SQL                                        |
| “BM25” retriever                              | PostgreSQL FTS plus local TF saturation  | Keyword candidate retrieval/ranking                           | `Bm25Retriever`; it is not corpus BM25                        |
| Deterministic reranker                        | Handwritten scoring                      | Reorder fused chunks                                          | `DeterministicRetrievalReranker`                              |

There is no neural NER model, cross-encoder reranker, sentence-transformers
Python service, custom ONNX model beyond the local Transformers.js artifacts, or
LLM-based planner in the production request path.

## Findings

### Critical

#### C-01 — The client receives a different and less-safe answer than the database stores

- **Location:** `src/services/conversations/conversation-pipeline.service.ts`,
  `TurnOrchestrator.run`; `src/controllers/conversations/conversation.controller.ts`,
  `ConversationController.stream`; `src/services/postprocessing/response-components.ts`,
  `UnsafeMarkupFilter`.
- **Root cause:** `onToken` emits each raw provider fragment immediately.
  `ResponsePostProcessingEngine.process` runs only after generation finishes.
  The cleaned/normalized/safety-filtered response is then persisted, while
  `ConversationController` builds its trace from the raw fragments.
- **Impact:** SSE consumers see content that cleaning, Markdown repair, unsafe
  markup filtering, or citation formatting may later change. Client-visible and
  persisted transcripts can disagree. The safety filter provides no protection
  to the streamed output.
- **Recommended fix:** make all transformations stream-safe and apply them before
  each emitted fragment, or explicitly constrain the stream to escaped plain text
  and reserve only transformations guaranteed not to alter content. Persist and
  finalize exactly the byte-equivalent assembled client answer. Add an invariant
  test comparing assembled token events to the stored assistant message.

#### C-02 — Grounded generation is not enforced

- **Location:** `src/services/conversations/conversation-pipeline.service.ts`,
  `TurnOrchestrator.run`; `src/services/retrieval-engine/retrieval-engine.service.ts`,
  `RetrievalEngine.retrieve`; `src/services/retrieval-engine/retrieval-components.ts`,
  `RetrievalConfidenceCalculator.calculate`.
- **Root cause:** retrieval confidence is calculated but never checked. There is
  no minimum relevance threshold, no empty-evidence gate for factual/recommendation
  tasks, and no deterministic verification that claims or recommended titles are
  supported. The LLM is always called after successful retrieval, including with
  empty or irrelevant context.
- **Impact:** a small generative model can fabricate facts or recommendations
  despite the trust-oriented prompt. This directly violates the documented
  grounding guarantee and the product’s primary trust requirement.
- **Recommended fix:** define task-specific evidence sufficiency policies before
  generation, return the deterministic insufficient-evidence response when they
  fail, and validate generated movie/person/date claims against allowed evidence
  before any client emission.

### High

#### H-01 — The deterministic planner is telemetry, not an executable planner

- **Location:** `src/services/query-understanding/task-planner.service.ts`,
  `TaskPlanner.plan`; `src/services/conversations/conversation-pipeline.service.ts`,
  `TurnOrchestrator.run`.
- **Root cause:** the planner produces `COUNT`, `CATALOG_SCAN`, `VECTOR_SEARCH`,
  and `ENTITY_LOOKUP` operations, but `TurnOrchestrator` passes only
  `QueryAnalysisResult` to `RetrievalEngine`; no operation executor consumes the
  plan.
- **Impact:** the `intent` SSE payload and persisted plan imply work that never
  happens. Count/statistics and structured metadata plans cannot produce verified
  figures. The planner adds complexity and state without controlling execution.
- **Recommended fix:** either execute the plan through one authoritative executor,
  or remove operation-level planning and expose only the routing decision actually
  used by `RetrievalEngine`.

#### H-02 — Two prompt templates deliberately discard retrieved evidence

- **Location:** `src/services/prompt-assembly/prompt-templates.ts`, templates
  `DATABASE_STATISTICS` and `METADATA_QUERY`.
- **Root cause:** both declare `acceptedContextTypes: []` and interpolate no
  context, even though their instructions refer to “supplied verified” data.
- **Impact:** metadata/statistics requests either elicit unsupported model output
  or a refusal. The retrieval and planner work preceding them is wasted.
- **Recommended fix:** implement deterministic structured query results and pass
  a typed, verified context block, or remove these task routes until such a source
  exists.

#### H-03 — Resolved entity IDs do not constrain semantic or keyword retrieval

- **Location:** `src/services/query-understanding/query-analysis.service.ts`,
  `QueryAnalysisEngine.analyze`; `src/services/retrieval-engine/retrievers.ts`,
  `PgVectorRetriever` and `Bm25Retriever`; `src/repositories/rag/vector.repository.ts`.
- **Root cause:** DB validation produces resolved IDs, and repository APIs support
  `movieIds`, but retrievers pass only generic constraints.
- **Impact:** a question about a known movie can retrieve semantically similar
  chunks from other films. The prompt receives mixed evidence and can attribute
  another movie’s fact to the requested title.
- **Recommended fix:** propagate resolved movie IDs into all selected retrievers;
  use aliases/resolved IDs in exact retrieval and represent unresolved ambiguity
  rather than silently widening.

#### H-04 — Hybrid “fusion” destroys relevance and ignores corroboration

- **Location:** `src/services/retrieval-engine/retrieval-components.ts`,
  `ResultFusion.fuse`.
- **Root cause:** each result list is normalized by its own maximum, guaranteeing
  every nonempty retriever a score of 1.0 for its top result. Duplicate chunks keep
  only the maximum instead of combining independent evidence.
- **Impact:** a weak top keyword/vector result becomes indistinguishable from a
  strong exact result, and agreement across retrievers earns no benefit. This can
  elevate irrelevant context and makes confidence numerically meaningless.
- **Recommended fix:** use calibrated weighted scores or reciprocal-rank fusion,
  combine contributions per chunk, preserve original diagnostics, and tune using
  a labeled retrieval set.

#### H-05 — Exact retrieval can starve multi-movie comparisons

- **Location:** `src/repositories/rag/vector.repository.ts`,
  `VectorRepository.exactEntitySearch`.
- **Root cause:** all matching movies share score 1 and rows are globally ordered
  only by `chunk_index` with one `LIMIT 24`.
- **Impact:** ordering ties are nondeterministic and one movie can consume most or
  all context, making comparisons incomplete or one-sided.
- **Recommended fix:** select a bounded, deterministic number of chunks per movie
  with a window function, then merge by entity and section priority.

#### H-06 — The pgvector query is unlikely to use the HNSW index

- **Location:** `src/repositories/rag/vector.repository.ts`,
  `semanticSearch` and `hybridSearch`.
- **Root cause:** semantic SQL orders by a computed similarity alias descending
  (`1 - distance`) rather than the raw pgvector distance operator ascending. The
  hybrid expression combines distance and FTS in one computed order.
- **Impact:** PostgreSQL cannot generally apply the pgvector nearest-neighbor index
  plan to these expressions, risking full scans as the chunk table grows.
- **Recommended fix:** confirm with `EXPLAIN (ANALYZE, BUFFERS)` in staging. Select
  ANN candidates with `ORDER BY embedding <=> query ASC LIMIT ...`, apply filters
  in the candidate query, and fuse/rerank afterward.

#### H-07 — Conversation memory stores incorrect movie identities and never records recommendations

- **Location:** `src/services/conversations/conversation-state.service.ts`,
  `canonicalMovieTitles`, `updateAfterExecution`, and
  `updateAfterAssistantResponse`; `src/services/conversations/conversation-pipeline.service.ts`,
  `toDocuments`.
- **Root cause:** execution document titles are section names or source URIs, not
  canonical movie titles. `assistantMovies` is always an empty array. Linked
  entities, evidence sections, pending clarification, and recommendation output
  are not populated by the active path.
- **Impact:** follow-ups can resolve “it/the second one” to `Plot`, `Music`, or a
  Wikipedia URI; recommendation continuity is absent; several persisted state
  fields give a false impression of active memory.
- **Recommended fix:** carry typed `movieId` and canonical title through retrieved
  chunks and execution results, extract selected recommendation IDs from a
  structured generation result, and delete state fields that have no writer and
  reader.

#### H-08 — Failed or aborted turns leave a persisted user message without a matching state transition

- **Location:** `src/services/conversations/conversation-manager.service.ts`,
  `ConversationService.respond`.
- **Root cause:** the user message is inserted before analysis in an independent
  transaction. Only successful/fallback completion atomically commits assistant
  state and message. Abort and post-token failures preserve the user message but
  not turn status/state.
- **Impact:** later history includes an apparently valid unanswered request while
  semantic state reflects an earlier turn. Retries duplicate user messages and
  can change reference resolution.
- **Recommended fix:** introduce an explicit turn record/status, mark aborted and
  failed turns transactionally, and exclude incomplete turns from conversational
  memory or resume them idempotently.

#### H-09 — Partial streams have no reliable terminal state

- **Location:** `src/services/conversations/conversation-pipeline.service.ts`, generation catch;
  `src/controllers/conversations/conversation.controller.ts`, stream catch.
- **Root cause:** once any generation token is emitted, a provider error is
  rethrown. The controller emits an ad-hoc `error` event containing the internal
  message, but no `done`, no assistant persistence, and no protocol-level outcome.
- **Impact:** clients may display a partial answer indefinitely or treat it as
  complete; the visible transcript is not recoverable from persistence; internal
  provider details leak to authenticated users.
- **Recommended fix:** define a documented terminal error event with a stable code,
  never expose raw errors, persist an explicit failed-turn record, and guarantee
  exactly one terminal `done` or `error` event.

#### H-10 — Disconnect cancellation covers only late generation work

- **Location:** `ConversationController.stream`, `ConversationService.respond`,
  `TurnOrchestrator.run`, `RetrievalEngine.retrieve`.
- **Root cause:** the abort signal reaches the generation gateway but is not passed
  into ONNX intent/emotion inference, DB entity validation, embedding, retrieval
  SQL, context assembly, or persistence calls.
- **Impact:** disconnected clients continue consuming CPU and database resources
  through most of the pipeline. Under disconnect storms this becomes a capacity
  and cost issue.
- **Recommended fix:** pass the signal through every service contract, check it at
  stage boundaries, use cancellable database operations or statement timeouts,
  and avoid starting new work after disconnect.

#### H-11 — Redis lock renewal failures can permit overlapping turns

- **Location:** `src/services/conversations/conversation-turn-coordinator.service.ts`,
  `ConversationService.acquireTurn` heartbeat.
- **Root cause:** renewal is fire-and-forget without `.catch`, result validation,
  logging, or loss-of-ownership cancellation.
- **Impact:** a rejected command can become an unhandled rejection and initiate
  process shutdown; a zero result or outage can let the lock expire while the turn
  still runs, admitting another turn. Optimistic state protects only the final
  commit, not the already-written user messages or resource use.
- **Recommended fix:** await/serialize renewal, validate the Lua result, abort the
  turn immediately on ownership loss, catch and log Redis failures, and use a
  fencing token in state commits.

#### H-12 — SSE has no backpressure or heartbeat strategy

- **Location:** `ConversationController.stream`; `ConversationService.respond`.
- **Root cause:** `res.write()` return values are ignored, the producer appends to
  an unbounded array, and no heartbeat comment is sent while classification,
  retrieval, model loading, or TTFT is pending.
- **Impact:** slow clients can cause per-request memory growth in both application
  and socket buffers. Reverse proxies can terminate quiet streams before the first
  token. Compression behavior is not explicitly disabled/flushed at route level.
- **Recommended fix:** pause production when writes return false and await `drain`,
  use a bounded async channel, send periodic SSE comments, explicitly bypass
  compression for SSE, and document proxy idle-time settings.

#### H-13 — Prompt trust boundaries are injection-prone

- **Location:** `src/services/prompt-assembly/prompt-assembly.service.ts` and
  `prompt-templates.ts`; context sources in
  `src/services/context-assembly/context-sources.ts`.
- **Root cause:** prior user/assistant text and imported Wikipedia/KB content are
  interpolated into a system message without escaping or a robust data boundary.
  Imported text can contain instruction-like text or closing delimiters.
- **Impact:** a previous user turn or poisoned knowledge document can override
  curator/grounding instructions and influence subsequent answers.
- **Recommended fix:** keep untrusted history in role-correct messages, serialize
  retrieved evidence as strict data with escaped delimiters, state that data cannot
  issue instructions, and add prompt-injection regression tests and output gates.

#### H-14 — Generic admin jobs bypass domain invariants and are not manageable

- **Location:** `src/services/admin/admin.service.ts`, `AdminService.enqueue`;
  `src/dto/admin/admin.dto.ts`, `enqueueJobSchema`;
  `src/workers/bullmq/runner.ts`, `work` registrations.
- **Root cause:** the API accepts arbitrary payloads for embeddings, ETL, and
  cleanup. It creates no Prisma `Job`, while workers use `persistUnlinked=false`.
  ETL payloads are cast, not domain-validated, and bypass the persistent ingestion
  start/advisory-lock workflow.
- **Impact:** malformed jobs fail or consume model memory, generic jobs never
  appear in `/admin/jobs`, and direct ETL jobs can race the supported ingestion/
  import exclusion and the global MediaWiki log sink.
- **Recommended fix:** remove the generic endpoint or provide a discriminated
  payload schema and domain command handlers. Always create the DB record and
  enqueue transactionally/outbox-style; forbid ETL outside `IngestionJobService`.

#### H-15 — CSV ingestion amplifies a single upload across API memory and Redis

- **Location:** `src/routes/admin/admin.routes.ts` memory storage;
  `IngestionJobService.start`; BullMQ job payload.
- **Root cause:** up to 10 MB is held as a Multer buffer, decoded and parsed, then
  the full CSV string is embedded in a Redis-backed BullMQ payload.
- **Impact:** concurrent admin uploads multiply heap usage, Redis memory, network
  traffic, and persistence/AOF size. Payload retention and retries preserve large
  copies.
- **Recommended fix:** stream to a protected file/object store, enqueue only an
  immutable file reference and checksum, and enforce concurrency/quota limits.

#### H-16 — Redis outages can hang request and worker operations indefinitely

- **Location:** `src/config/redis.ts` (`maxRetriesPerRequest: null`) and all Redis
  users including auth cache, turn locks, queues, TMDB cache, and shutdown.
- **Root cause:** commands are configured for unbounded retry with no per-operation
  deadline or circuit breaker.
- **Impact:** HTTP requests, lock acquisition/release, readiness, and shutdown can
  remain pending during Redis partitions, causing thread/resource accumulation and
  failed graceful termination.
- **Recommended fix:** use bounded retry/timeouts appropriate to API versus BullMQ
  connections, add circuit breakers/fallbacks where safe, and bound shutdown
  operations.

#### H-17 — Graceful shutdown is shorter than valid chat and worker operations

- **Location:** `src/server.ts`, `shutdown`; `src/workers/bullmq/runner.ts`,
  `shutdown`; `docker-compose.yml` stop grace.
- **Root cause:** API hard-exits after 10 seconds although generation timeout is
  120 seconds or more. Worker has no internal deadline and only checkpoints ETL
  between documents; Compose grants 20 seconds.
- **Impact:** active SSE responses are truncated and DB/Redis/model cleanup may not
  finish. Long ingestion or PostgreSQL tools can be SIGKILLed before state is
  reconciled.
- **Recommended fix:** stop accepting traffic, signal active turns/jobs, wait for
  bounded cooperative cancellation, align application and orchestrator grace
  periods, and persist interruption state before exit.

#### H-18 — Session creation/login is not atomic and races per device

- **Location:** `src/services/auth/auth.service.ts`, `AuthService.startSession`.
- **Root cause:** session upsert, old refresh-token revocation, JWT creation, and
  new refresh-token creation are separate operations. Concurrent logins can both
  revoke before either creates, and failures leave a partially changed session.
- **Impact:** multiple live token families can exist for one device or a login can
  invalidate prior tokens without issuing a replacement.
- **Recommended fix:** perform DB state changes in a serializable transaction or
  advisory-lock by user/device, create the replacement family atomically, then
  issue the access token from committed state.

#### H-19 — Production dependencies contain known high-severity advisories

- **Location:** `package.json` / `pnpm-lock.yaml` through
  `@huggingface/transformers`.
- **Root cause:** installed dependency graph includes vulnerable `adm-zip <0.6.0`
  and `sharp <0.35.0`.
- **Impact:** the reported advisories include crafted-ZIP memory exhaustion and
  inherited libvips vulnerabilities. Exploitability depends on whether untrusted
  archives/images reach those transitive libraries, but vulnerable code ships in
  production.
- **Recommended fix:** upgrade Transformers.js or apply validated overrides to
  patched versions, rebuild native artifacts, run model-loading regression tests,
  and enforce dependency scanning in CI.

#### H-20 — Expensive model-backed search is unauthenticated and rate limiting is per process

- **Location:** `src/routes/search/search.routes.ts`; `RetrievalService.retrieve`;
  `src/middleware/security/rate-limit.middleware.ts`.
- **Root cause:** public search invokes local embedding inference and vector SQL.
  The default express-rate-limit memory store is not shared across replicas.
- **Impact:** a caller can saturate CPU and PostgreSQL; horizontally scaling the
  API multiplies the permitted rate and process restarts reset counters.
- **Recommended fix:** authenticate or separately throttle expensive endpoints,
  use a shared Redis rate-limit store, add per-user/concurrency budgets, and cap
  model inference queues.

#### H-21 — Production logging defaults expose conversation content

- **Location:** `ConversationService.respond` logging;
  `PipelineTrace.start/complete`; `docker-compose.yml` environment.
- **Root cause:** full user and assistant messages are logged by the conversation
  completion event. Pipeline tracing logs query/response previews. Compose enables
  `DEBUG_PIPELINE=true` and pretty request-cycle logging in its common production
  environment.
- **Impact:** personal conversations and copyrighted content are copied into
  stdout/log aggregation with no retention or consent controls. Pretty logs also
  reduce machine parseability.
- **Recommended fix:** default debug tracing off, log hashes/IDs and metrics rather
  than content, gate sampled content logs behind explicit secure diagnostics, and
  define retention/access policy.

#### H-22 — Privileged mutations have no audit trail

- **Location:** admin controllers/services and Prisma `AuditLog` model.
- **Root cause:** `AuditLog` exists but no production code writes it for imports,
  exports, job controls, deletion, role-sensitive operations, or retries.
- **Impact:** destructive or data-moving administrator actions are not attributable
  for incident response or compliance.
- **Recommended fix:** write immutable audit events in the same transaction as
  privileged state changes, including actor, target, request ID, before/after, and
  outcome; protect log retention from ordinary admins.

### Medium

#### M-01 — “BM25” is not BM25

- **Location:** `src/services/retrieval-engine/retrievers.ts`, `Bm25Retriever` and
  `bm25Score`; `VectorRepository.keywordSearch`.
- **Root cause:** PostgreSQL `ts_rank_cd` selects candidates; a local formula uses
  term frequency and fixed average document length but no corpus document
  frequency/IDF.
- **Impact:** naming and documentation overstate ranking semantics; rare terms do
  not receive BM25 weighting and tuning assumptions are invalid.
- **Recommended fix:** rename it to FTS/TF reranking or implement real corpus BM25
  with maintained statistics and evaluation.

#### M-02 — Exact title lookup ignores aliases and resolver identity

- **Location:** `VectorRepository.exactEntitySearch`.
- **Root cause:** only `movies.title ILIKE entity` is used; aliases and resolved
  IDs are ignored.
- **Impact:** alternate, localized, or punctuation-normalized titles validated by
  the catalog can still produce empty exact retrieval.
- **Recommended fix:** query by resolved UUID, with `movie_aliases` only as the
  deterministic fallback.

#### M-03 — Entity extraction accepts unvalidated quoted phrases and broad role phrases

- **Location:** `src/services/query-understanding/nlp-query-analyzer.service.ts`,
  deterministic candidate extraction and validation flags.
- **Root cause:** quoted strings can become movie entities without catalog
  validation; several person/franchise/studio patterns also bypass validation.
- **Impact:** ordinary text can become a high-confidence entity, distort intent,
  force retrieval, or add ineffective constraints.
- **Recommended fix:** validate all movie-title candidates against the catalog;
  keep unmatched quoted text as an untrusted phrase, and require stronger lexical
  evidence for people/studios/franchises.

#### M-04 — Fuzzy entity resolution hides ambiguity and may misclassify people

- **Location:** `src/repositories/movies/movie.repository.ts`,
  `MovieRepository.resolveCatalogEntities`.
- **Root cause:** `DISTINCT ON` selects one similarity winner at a fixed threshold.
  Person type is inferred from the most frequent catalog role rather than the
  query’s role constraint. No trigram indexes were found on the searched title,
  alias, and person expressions.
- **Impact:** similarly named films are silently conflated; a director with more
  acting credits can fail director validation; fuzzy scans degrade with catalog
  size.
- **Recommended fix:** return ranked candidates with ambiguity thresholds, filter
  people by requested role during SQL resolution, and add appropriate trigram/
  normalized-expression indexes.

#### M-05 — Extracted constraints are only partially implemented

- **Location:** query constraint extraction and
  `buildMovieConstraintFilter` in `vector.repository.ts`.
- **Root cause:** studio, mood, requested count, and some relationship/seed
  constraints have no SQL or downstream consumer. Retrieval always returns a
  fixed top eight. Genre list matching is any-of, with no explicit all-of mode.
- **Impact:** the system claims constraints in analysis/plan events while silently
  ignoring them, producing poor personalized recommendations.
- **Recommended fix:** define one typed capability matrix; reject unsupported
  constraints or implement them end-to-end. Use requested count to set safe limits.

#### M-06 — Context lacks explicit movie identity and can drop the best block

- **Location:** `context-sources.ts`, `ContextCompressor.fit`, and
  `TurnOrchestrator.toDocuments`.
- **Root cause:** retrieval blocks use URI/section without a canonical film label.
  A block larger than remaining budget is skipped instead of truncated.
- **Impact:** evidence from multiple films is easy for the model to mix, and the
  highest-ranked long chunk can be discarded in favor of weaker later chunks.
- **Recommended fix:** include typed movie ID/title/source/section attributes and
  truncate/summarize deterministically at safe boundaries while preserving rank.

#### M-07 — Token budgeting is a character heuristic and ignores full model limits

- **Location:** `ContextAssemblyEngine` default 4,000-token budget;
  `TokenEstimator`; `estimatePromptTokens`.
- **Root cause:** character-count/4 approximations are used independent of the
  configured tokenizer, history, template overhead, and `num_ctx`.
- **Impact:** multilingual or markup-heavy prompts can overflow context or waste
  available space, increasing latency and failure risk.
- **Recommended fix:** use the Qwen tokenizer locally, reserve completion/system
  overhead, and enforce a total prompt budget derived from configured context.

#### M-08 — Answer preferences are persisted but not applied to generation

- **Location:** `ConversationStateService.applyAnswerPreferences` and prompt/context
  assembly.
- **Root cause:** preferences are updated in state but not included in prompt
  assembly or generation token limits.
- **Impact:** remembered length, spoiler, explanation, recommendation-style, and
  genre preferences do not reliably influence answers.
- **Recommended fix:** pass a validated preference block into compatible templates
  and derive bounded generation options from it.

#### M-09 — Archived conversations remain writable chat targets

- **Location:** `ConversationRepository.findOwned`.
- **Root cause:** lookup filters `deletedAt` but not conversation `status`.
- **Impact:** archived threads can receive messages and state mutations, violating
  lifecycle semantics.
- **Recommended fix:** require the active status for chat writes and define an
  explicit unarchive transition.

#### M-10 — State corruption is silently erased

- **Location:** `ConversationStateService.hydrate`.
- **Root cause:** any schema mismatch returns a completely empty state with no log,
  version migration, or quarantine.
- **Impact:** deploys or malformed data can silently erase continuity and conceal
  persistent-state defects.
- **Recommended fix:** version state, migrate known versions, log validation
  failures without sensitive content, and fail/repair deliberately.

#### M-11 — Intent/emotion inference is sequential and unbounded

- **Location:** `QueryAnalysisEngine.analyze` and `NeuralClassifiers`.
- **Root cause:** independent intent and emotion model calls are awaited
  sequentially. Emotion inference runs for every query even though active prompts
  do not use it. No inference semaphore/bulkhead is present.
- **Impact:** avoidable latency and CPU saturation under concurrent requests.
- **Recommended fix:** remove unused emotion inference or use it in an explicit
  policy; run independent inference concurrently and bound model concurrency.

#### M-12 — The deterministic intent vocabulary has predictable routing holes

- **Location:** `intent-decision.service.ts` and
  `nlp-query-analyzer.service.ts` evidence patterns.
- **Root cause:** movie-domain proof depends on a narrow list of lexical patterns
  and successful title/entity extraction; broad default movie evidence becomes
  `MOVIE_FACT`.
- **Impact:** valid movie requests outside those patterns can route to general
  chat, while weak movie words can over-trigger retrieval.
- **Recommended fix:** create explicit hierarchical rules (non-movie overrides,
  task verbs, validated catalog entity, domain evidence), calibrate against hard
  negatives, and log decision reasons as metrics.

#### M-13 — Response markup filtering is incomplete even for stored output

- **Location:** `UnsafeMarkupFilter.apply`.
- **Root cause:** it removes only script/style blocks and Markdown javascript URLs.
  It does not sanitize event-handler attributes, iframe/object/svg payloads, HTML
  links, or data URLs.
- **Impact:** if a frontend renders assistant Markdown with raw HTML enabled, stored
  output can still enable client-side injection. Risk is conditional on renderer
  configuration.
- **Recommended fix:** emit escaped plain text or sanitize with a maintained
  allow-list at the rendering boundary; never rely on regex HTML sanitization.

#### M-14 — Movie cache expiry is written but not enforced

- **Location:** `src/repositories/movies/movie.repository.ts`, cache reads.
- **Root cause:** `MovieCache.expiresAt` is stored but queries do not exclude stale
  records.
- **Impact:** local-first endpoints can serve indefinitely stale TMDB content and
  never refresh it.
- **Recommended fix:** filter on expiry, refresh with stale-while-revalidate if
  desired, and delete expired rows in scheduled maintenance.

#### M-15 — Public search silently overrides its source filter

- **Location:** `src/services/rag/retrieval.service.ts`,
  `RetrievalService.retrieve`.
- **Root cause:** the service replaces the caller’s source choice with a hardcoded
  `sourceTypes: ['wikipedia']`.
- **Impact:** the API contract accepts a filter that does not affect results.
- **Recommended fix:** either honor and validate supported source types or remove
  the parameter from DTO/OpenAPI.

#### M-16 — Two incompatible hybrid retrieval implementations exist

- **Location:** `RetrievalEngine`/retrievers for chat versus
  `VectorRepository.hybridSearch` through public `RetrievalService`.
- **Root cause:** chat uses per-retriever normalization and deterministic reranking;
  public search uses a fixed 0.75/0.25 SQL expression.
- **Impact:** “hybrid search” has different ranking behavior by endpoint, duplicates
  tuning logic, and makes retrieval validation ambiguous.
- **Recommended fix:** establish one authoritative retrieval/fusion service with
  endpoint-specific result projection only.

#### M-17 — Ingestion uses high round-trip transactions

- **Location:** `VectorRepository.replaceChunks` and
  `WikipediaPersistenceService.save`.
- **Root cause:** chunks are deleted then inserted one at a time with raw SQL inside
  a transaction; embeddings for all chunks are retained before persistence.
- **Impact:** large articles hold longer transactions, increase WAL/lock time, and
  incur one DB round trip per chunk.
- **Recommended fix:** batch/COPY inserts, bound embedding batches, and shorten the
  catalog transaction while retaining per-document atomicity.

#### M-18 — MediaWiki client has process-global mutable state and global serialization

- **Location:** `MediaWikiClient.tail`, `logSink`, and `inFlight`.
- **Root cause:** every MediaWiki request is serialized through one promise chain,
  and ingestion replaces a singleton logging sink.
- **Impact:** independent pages cannot use safe bounded concurrency, throughput is
  artificially low, and bypassed/concurrent ETL jobs can receive each other’s logs.
- **Recommended fix:** use an instance per ingestion with a bounded rate limiter,
  immutable log callback, and shared request cache without global mutable sinks.

#### M-19 — Worker job state is marked failed before BullMQ exhausts retries

- **Location:** `src/workers/bullmq/runner.ts`, `work` catch handler.
- **Root cause:** linked DB jobs are marked `FAILED` on every failed attempt, while
  queue defaults permit five attempts.
- **Impact:** operators and APIs observe a terminal failure while BullMQ may retry
  and later reactivate/complete the same job; timestamps and status history become
  misleading.
- **Recommended fix:** inspect `attemptsMade`/configured attempts and mark terminal
  failure only on the last attempt; record intermediate attempt failures separately.

#### M-20 — Worker health and reconciliation are insufficient

- **Location:** `src/workers/bullmq/healthcheck.ts`; reconciliation lease in
  `runner.ts`.
- **Root cause:** health checks only PostgreSQL and Redis, not worker processor
  readiness, paused/stalled/error state, model readiness, or queue liveness. The
  reconciliation lease is never token-released/renewed and can expire during a
  long reconciliation.
- **Impact:** the worker can be reported healthy while not consuming jobs, and
  multiple replicas can overlap reconciliation after lease expiry.
- **Recommended fix:** expose process-local readiness/heartbeat per worker,
  processor and queue-lag metrics, and use a renewable token-checked lease.

#### M-21 — Cleanup is a queue without a scheduler

- **Location:** cleanup processor in `runner.ts`; queue registrations.
- **Root cause:** no repeat schedule or startup enqueue exists; only an administrator
  can submit it through the problematic generic job endpoint.
- **Impact:** expired tokens/sessions and other intended maintenance accumulate.
- **Recommended fix:** register an idempotent repeatable BullMQ job with singleton
  semantics or run cleanup through a database scheduler.

#### M-22 — Worker/API deployment is unnecessarily coupled

- **Location:** `docker-compose.yml` worker `depends_on` API health.
- **Root cause:** worker startup waits for API readiness, which itself requires
  Ollama inference readiness.
- **Impact:** ingestion and maintenance remain unavailable during an unrelated API
  or answer-model outage.
- **Recommended fix:** depend only on PostgreSQL/Redis and worker-specific model
  prerequisites; deploy API and worker as independently recoverable workloads.

#### M-23 — Registration and authorization edge cases are not normalized

- **Location:** `AuthService.register`, `startSession`; request auth middleware.
- **Root cause:** email existence is prechecked before create (TOCTOU), unique races
  become generic 500s, and access JWTs omit issuer/audience/token-type claims.
- **Impact:** duplicate registration races leak as internal failures and token
  validation has weaker environment/service binding than necessary.
- **Recommended fix:** translate Prisma unique errors to conflict and include/
  validate issuer, audience, subject, and explicit access-token type.

#### M-24 — Rate limiting depends on a fixed proxy topology

- **Location:** `src/app.ts` (`trust proxy = 1`) and rate-limit middleware.
- **Root cause:** one trusted hop is hardcoded rather than deployment-configured.
- **Impact:** a different ingress chain can collapse users to one IP or allow
  spoofed forwarded addresses, weakening throttling and logs.
- **Recommended fix:** configure and validate trusted proxy CIDRs/hop count per
  environment.

#### M-25 — KB transfer validation and upload cleanup are incomplete

- **Location:** `knowledge-base-upload.ts`, global `errorHandler`, and
  `KnowledgeBaseArchiveService` import validation.
- **Root cause:** the middleware initially trusts extension; Multer errors are
  mislabeled as CSV errors and do not centrally remove a partially written dump.
  Archive validation checks selected table entries but has no explicit schema/
  app-version or embedding-fingerprint compatibility manifest.
- **Impact:** failed uploads can orphan large files, operator diagnostics are
  misleading, and incompatible archives fail late after expensive tooling work.
- **Recommended fix:** centralize temporary-file cleanup on every error/disconnect,
  return generic upload errors, and require a signed/versioned manifest with table,
  dimension, fingerprint, size, and checksum validation before restore.

#### M-26 — Exports may capture an in-progress ingestion snapshot

- **Location:** `KnowledgeBaseTransferService.startExport`.
- **Root cause:** exports enforce a single transfer but do not exclude an active
  ingestion, unlike imports.
- **Impact:** `pg_dump` is transactionally consistent but can capture a partially
  completed batch of an ingestion job, producing a logically incomplete catalog.
- **Recommended fix:** coordinate exports with the knowledge-write advisory lock or
  explicitly document/version partial snapshots.

#### M-27 — Readiness does not represent answer capability after startup

- **Location:** `src/app.ts`, `/health/ready`; `src/server.ts` startup.
- **Root cause:** startup warms Ollama and models once, but readiness thereafter
  checks only PostgreSQL and Redis.
- **Impact:** orchestration continues routing chat traffic when Ollama or local
  model inference has become unavailable.
- **Recommended fix:** expose separate dependency/readiness checks with short,
  cached model probes and avoid expensive generation on every health request.

#### M-28 — No explicit database pool or statement-timeout policy

- **Location:** Prisma configuration and `DATABASE_URL`; raw retrieval SQL.
- **Root cause:** pool capacity, acquisition timeout, transaction timeout, and SQL
  statement timeout are left to URL/runtime defaults.
- **Impact:** combined auth, chat, vector scans, and workers can exhaust connections
  or run costly retrieval queries without a bounded database budget.
- **Recommended fix:** size API/worker pools independently, set acquisition and
  statement timeouts, and monitor saturation/slow queries.

#### M-29 — Observability does not provide production SLO signals

- **Location:** logger/PipelineTrace, chat pipeline, worker runner, health routes.
- **Root cause:** metrics exist as individual log fields only; there is no metrics
  endpoint/exporter or distributed trace. Pipeline redaction treats keys
  containing “token” as sensitive, hiding prompt/completion token diagnostics in
  stage traces. Stored assistant model is `configured-provider`, not the actual
  provider/model.
- **Impact:** operators cannot reliably alert on TTFT, retrieval latency, queue lag,
  abort rate, model throughput, lock loss, DB/Redis pool health, or grounding
  failures, and persisted model attribution is false.
- **Recommended fix:** emit OpenTelemetry/Prometheus metrics and traces, separate
  token counts from token values in redaction, and persist actual generation
  provider/model/finish reason/metrics.

#### M-30 — Evaluation vocabulary and documented validation are stale

- **Location:** `src/evaluation/benchmark-dataset.ts` and evaluation types versus
  current query/retrieval strategies; `docs/ARCHITECTURE_AUDIT.md` and
  `docs/FINAL_ARCHITECTURE_VALIDATION.md`.
- **Root cause:** evaluation still describes `STRUCTURED`, `GRAPH`, and legacy
  planner telemetry, while production uses `NONE/MEMORY/EXACT_ENTITY/KEYWORD/
SEMANTIC/HYBRID`. Documentation asserts no dead components and complete
  production validation despite the disconnected planner/state paths above.
- **Impact:** CI quality scores can pass without testing the actual production
  retrieval semantics; architecture documentation is not reliable evidence.
- **Recommended fix:** derive evaluation adapters from production result types,
  test real operation execution and retrieval policies, and update documentation
  only after code-level invariants are enforced.

### Low / maintainability

#### L-01 — Dead and duplicate symbols remain

- **Location:** Knip results across `env.ts`, answer preferences, query-plan
  interfaces, context sources, preprocessing processors, prompt assembly, local
  model files, plus duplicate DTO exports.
- **Root cause:** public barrels and schemas retained after architecture cleanup.
- **Impact:** misleading API surface and maintenance noise.
- **Recommended fix:** remove or unexport symbols after confirming package/public
  compatibility; configure Knip to mark the Docker healthcheck entry explicitly.

#### L-02 — Duplicate admin routes expose the same ingestion behavior

- **Location:** `admin.routes.ts`: `/etl/jobs/start` and `/etl/import`.
- **Root cause:** two route names call the same controller without a documented
  compatibility/deprecation contract.
- **Impact:** duplicate API surface and client ambiguity.
- **Recommended fix:** retain one canonical route; if compatibility is required,
  document and time-bound the alias.

#### L-03 — Generic job pause/resume routes are semantically misleading

- **Location:** `/jobs/:id/pause` and `/jobs/:id/resume` call
  `IngestionJobService`, while generic jobs use Prisma `Job`.
- **Root cause:** controller/service naming conflates two job models.
- **Impact:** a generic job UUID receives “ingestion not found,” and Redis
  `job-control:*` is not controlled by this API.
- **Recommended fix:** remove generic controls or implement them against the correct
  model and worker protocol.

#### L-04 — Request IDs accept arbitrary client strings

- **Location:** `request-id.middleware.ts`.
- **Root cause:** `x-request-id` has no format or length bound.
- **Impact:** oversized/control-character identifiers can pollute logs and response
  headers, subject to Node’s header validation.
- **Recommended fix:** accept a bounded safe pattern (for example UUID/ULID), else
  generate a server ID.

#### L-05 — Refresh-token logout DTO and implementation disagree

- **Location:** auth logout schema/controller versus `AuthService.logout`.
- **Root cause:** the body can carry a refresh token, but logout revokes the
  authenticated session without using it.
- **Impact:** misleading public contract and dead input.
- **Recommended fix:** remove the field or define precise token/family logout
  semantics.

#### L-06 — `MovieEmbedding`, `Conversation.summary`, and parts of semantic state are dead data structures

- **Location:** Prisma schema and production call graph.
- **Root cause:** no production read/write path uses `MovieEmbedding`; conversation
  summary is selected but not generated or consumed; multiple state fields have
  no effective producer/consumer.
- **Impact:** schema and architecture imply features that do not exist and increase
  migration/export surface.
- **Recommended fix:** remove them through explicit migrations unless a concrete,
  immediate production wiring step exists.

#### L-07 — Source metadata uses the chunk ID as the document ID

- **Location:** `TurnOrchestrator.toDocuments`.
- **Root cause:** `documentId: chunk.id` is assigned because compact chunks discard
  the actual document ID.
- **Impact:** persisted source provenance and downstream diagnostics are wrong.
- **Recommended fix:** preserve document ID in `CompactRetrievedChunk` and map it
  correctly.

#### L-08 — Citation formatting is effectively dormant

- **Location:** prompt templates and `CitationFormatter`.
- **Root cause:** prompts never instruct the model to emit supported source IDs and
  no requested citation IDs are passed. Unknown markers remain unchanged.
- **Impact:** citation metadata is normally empty despite a dedicated component.
- **Recommended fix:** either remove it or implement structured citation emission
  and reject unknown IDs.

## Component and dependency audit

| Component                       | Technology/model                                  | Responsibility                                  | Called by                   | Calls into                         | Assessment                                                         |
| ------------------------------- | ------------------------------------------------- | ----------------------------------------------- | --------------------------- | ---------------------------------- | ------------------------------------------------------------------ |
| Express app/middleware          | Express, Helmet, CORS, Passport, compression      | HTTP policy and routing                         | `server.ts`                 | routes, PostgreSQL/Redis health    | Required; proxy/rate/SSE/readiness issues                          |
| Auth controllers/services/repos | Passport JWT, jose, Argon2, Prisma                | Identity, sessions, refresh rotation, RBAC      | auth/user/admin/chat routes | PostgreSQL                         | Required; refresh rotation is transactional, login creation is not |
| Conversation controller/manager | Express SSE, async generators                     | Serialize turns and stream events               | chat route                  | Redis, Prisma, orchestrator        | Required; buffering/cancellation/state gaps                        |
| Preprocessing/resolver          | Deterministic rules                               | Normalize and resolve conversational references | orchestrator                | state                              | Required; state inputs are unreliable                              |
| Query analysis                  | Rules + two ONNX classifiers + DB validation      | Intent, task, entities, constraints, route      | orchestrator                | ONNX, PostgreSQL                   | Required; emotion redundant, entity/intent gaps                    |
| Task planner                    | Deterministic                                     | Produce advertised operations and SSE intent    | orchestrator                | none                               | **Redundant in current form; operations unused**                   |
| Retrieval engine                | MiniLM, pgvector, PostgreSQL FTS, exact SQL       | Candidate search/fusion/rerank                  | orchestrator/debug          | ONNX, PostgreSQL                   | Required; fusion, scoping, ANN issues                              |
| Context assembly                | Deterministic                                     | Merge history/evidence within budget            | orchestrator                | retrieval/history                  | Required; identity/budget/injection issues                         |
| Prompt assembly                 | Deterministic templates                           | Create system/user prompts                      | orchestrator/debug          | context                            | Required; metadata/statistics broken                               |
| Generation engine               | Ollama Qwen by default; optional remote providers | Final answer stream and metrics                 | orchestrator/debug          | HTTP gateways                      | Required; only normal-request LLM call                             |
| Post-processing                 | Regex/deterministic                               | Clean/normalize/citations                       | orchestrator                | generation/retrieval               | Required only if moved before client visibility                    |
| Movie/TMDB service              | Prisma, Redis, TMDB HTTP                          | Catalog/movie endpoints                         | movie routes                | PostgreSQL, Redis, TMDB            | Required; stale cache and external dependency behavior             |
| Public retrieval service        | MiniLM + alternate hybrid SQL                     | `/search` endpoint                              | search route                | ONNX, PostgreSQL                   | Duplicates chat retrieval semantics                                |
| Ingestion service               | CSV, MediaWiki HTTP, ONNX embeddings              | Build catalog and KB chunks                     | ETL worker                  | MediaWiki, PostgreSQL              | Required; memory/serialization/performance concerns                |
| BullMQ worker                   | BullMQ/Redis                                      | ETL, transfer, embedding, cleanup work          | worker entrypoint           | Prisma, Redis, model/tool services | Required; job API/health/retry/shutdown gaps                       |
| KB transfer                     | pg_dump/pg_restore/psql, filesystem               | Export/import KB tables                         | transfer worker/admin       | PostgreSQL tools, disk             | Required if product feature; needs stronger validation/audit       |
| Cache service                   | Redis                                             | General/TMDB caching                            | movie services              | Redis                              | Required; hard-failure behavior and stale DB cache                 |
| Evaluation/smoke CLIs           | Vitest/custom harness                             | Offline scoring/live acceptance                 | scripts/CI/manual           | production adapters                | Non-production; stale evaluation vocabulary                        |

## State, transaction, retry, and cleanup assessment

- The successful assistant state update and assistant message insert are correctly
  combined in one optimistic Prisma transaction. This is the strongest transaction
  boundary in the chat path.
- No database transaction is held open during LLM streaming, which avoids a major
  lock/resource anti-pattern.
- Refresh-token rotation uses a conditional update inside a transaction and detects
  replay; this is materially safer than login/session creation.
- PostgreSQL import uses transaction-oriented restore scripting and bounded expanded
  bytes, but operational validation and cleanup remain incomplete.
- Provider retries are limited to two for retryable pre-stream HTTP/network errors
  and honor cancellation during backoff. Mid-stream failures intentionally cannot
  retry without duplicate-token semantics, but the SSE terminal behavior is
  incomplete.
- MediaWiki retries are bounded, but ingestion catches each row error and continues;
  a partially successful run is marked successful. This is acceptable only if the
  product explicitly defines partial success and exposes failed-row counts as a
  non-success state; currently the final status is `COMPLETED`.
- Redis lock release uses a token-checked Lua script, but renewal and release errors
  are not handled robustly.

## Documented architecture deviations

| Documented claim                                                  | Code evidence                                                                 | Verdict                    |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------- | -------------------------- |
| Deterministic plan controls task execution                        | `TaskPlanner` output is never consumed by retrieval/execution                 | Does not match             |
| True streamed response is post-processed consistently             | raw tokens are emitted before post-processing                                 | Does not match             |
| Disconnect cancels the entire pipeline                            | only generation receives the signal; early ML/DB work does not                | Does not match             |
| Grounded answers do not guess                                     | retrieval confidence is unused and no evidence/output gate exists             | Not enforced               |
| Conversation preferences and recommendations persist across turns | preferences are not prompted; assistant recommendations are never recorded    | Does not match             |
| All extracted filters are applied in SQL                          | several extracted fields have no SQL consumer                                 | Partially matches          |
| BM25 keyword retrieval                                            | implementation has no IDF/corpus BM25 statistics                              | Does not match terminology |
| Every production component is active and no dead code remains     | dead schema fields, dormant citations/state, unused exports, duplicate routes | Does not match             |
| SSE contract is `status`, `intent`, `sources`, `token`, `done`    | failure path emits undocumented `error` and omits `done`                      | Partially matches          |
| Readiness represents service readiness                            | runtime check excludes LLM/ONNX health                                        | Partially matches          |

## Prioritized remediation roadmap

### P0 — Block production release

1. Make streamed and persisted content identical; apply a real output safety policy
   before bytes reach the client.
2. Add deterministic evidence sufficiency and claim/title grounding gates. Do not
   invoke the LLM for unsupported factual/recommendation tasks.
3. Either execute planner operations or delete the pretend operation plan; repair
   metadata/statistics routes with verified structured data.
4. Propagate canonical entity IDs through all retrieval modes and repair hybrid
   fusion, exact comparison balancing, and ANN SQL plans.
5. Repair conversation state with typed movie IDs and explicit failed/aborted turn
   records.
6. Patch the two high-severity production dependency advisories.

### P1 — Reliability and security

1. Implement bounded SSE backpressure, heartbeat, stable terminal errors, and
   end-to-end cancellation.
2. Make Redis lock renewal ownership-aware; add fencing. Bound Redis operations.
3. Make session creation atomic and deploy shared rate limiting/concurrency
   controls for model-backed endpoints.
4. Remove/bind the generic job endpoint, validate queue payloads, and align DB job
   state with BullMQ attempts.
5. Align graceful shutdown with maximum operation times; improve worker and model
   readiness.
6. Disable content/debug logs by default and implement immutable admin auditing.
7. Harden prompt/data boundaries and client rendering sanitization.

### P2 — Retrieval, data, and performance

1. Consolidate the two hybrid-search implementations and benchmark calibrated
   fusion on labeled queries.
2. Batch vector writes, add resolver indexes, enforce cache expiry, and configure
   database pool/statement budgets.
3. Move CSV payloads out of Redis; make MediaWiki ingestion instance-scoped with
   bounded concurrency.
4. Complete or explicitly reject studio/mood/count/relationship constraints.
5. Use the actual tokenizer for context budgeting and include typed source identity.

### P3 — Maintainability and truthful documentation

1. Remove dead schemas, exports, state, citation code, duplicate routes, and the
   unused `MovieEmbedding`/summary structures after compatibility review.
2. Rebase evaluation types and datasets on the actual production architecture.
3. Add static policy checks for forbidden raw-error SSE payloads, generic queue
   casts, and unconsumed plan fields.
4. Update architecture/deployment documentation only after the listed invariants
   are demonstrably implemented.

## Approval conditions

Production approval should require all P0 items, the P1 streaming/lock/shutdown/
rate-limit/audit controls, patched dependency scans, and focused concurrency and
failure-mode tests. A green TypeScript build and normal-path smoke test are not
sufficient because the release-blocking defects are architectural invariants and
failure-path behaviors.
