# Backend split: what goes, what stays (for review)

**Branch:** `refactor/next-and-firebase` · **Goal:** `backend/` becomes the **chat microservice** only. Anything a general Firebase service (or plain Next.js) can cover leaves. **Status (2026-11-30): done.**
- Every controller and route except chat is deleted. `POST /api/v1/chat { query, history }` is the only endpoint, and it is stateless.
- Auth, conversations, movies, search, admin, debug, Redis, BullMQ, the worker and the reranker are removed.
- Ingestion (`services/ingestion`, merged with the former `services/knowledge`) is kept with no routes. It runs async in the API process on the same database. The embedder lives in `services/ingestion/` too. The knowledge-base export/import feature was deleted.
- `evaluation/` and `smoke/` are still in place, undecided.

API details for everything that leaves are in [`api-reference.md`](api-reference.md).

The chat microservice needs, at runtime:
- `services/chat/**`;
- the embedding service;
- the catalog and vector repositories (Postgres + pgvector);
- the LLM gateways;
- logger, config and errors.

## 1. Goes: Firebase / Next.js covers it

| Area | Files in `backend/src` | Replaced by | Prisma models that go |
|---|---|---|---|
| **Auth** (register, login, refresh, logout, JWT, passport, roles) | `services/auth/*`, `routes/auth`, `controllers/auth`, `dto/auth`, `repositories/auth`, `interfaces/auth`, `utils/crypto.ts`, `types/express.d.ts` | **Firebase Auth**; admin role as a custom claim | User, Role, Permission, UserRole, RolePermission, Session, RefreshToken |
| **Auth middleware** | `middleware/auth/*` | A small Firebase ID-token check in the microservice, so only the Next.js server, or a signed-in user, can call it | — |
| **Conversations** (CRUD, history, saving turns, SSE to the browser) | `services/user/conversation.service.ts`, `routes/conversations`, `controllers/conversations`, `dto/conversations`, `repositories/conversations` | **Firestore** for storage. A **Next.js route** loads history, calls the microservice and saves both messages | Conversation, ConversationStateRecord, Message |
| **Turn lock** (one turn per conversation) | `services/user/conversation-turn-lock.ts` | A Firestore transaction / flag on the conversation doc | — |
| **Movies** (TMDB proxy: trending, details…; 6 of 9 routes unused) | `routes/movies`, `controllers/movies`, `dto/movies`, `repositories/movies`, `gateways/movies/tmdb.gateway.ts` | **Next.js route handlers**; cache in Firestore if needed | MovieCache |
| **Search** (`GET /search`, unused) | `routes/search`, `controllers/search`, `dto/search` | Dropped | — |
| **Admin dashboard reads** (overview, documents list, cache status) | parts of `services/admin/admin.service.ts`, `controllers/admin`, `routes/admin`, `dto/admin` | The feature-flagged admin section in Next.js. It reads stats from the microservice (see section 3) | — |
| **Admin audit** (exists, never mounted) | `middleware/security/admin-audit.middleware.ts` | Dropped | AuditLog |
| **Rate limiting** | `middleware/security/rate-limit.middleware.ts` | Next.js / Firebase App Check in front. Keep only if the microservice is public | — |
| **API docs page** | `routes/openapi.ts` | Dropped (`docs/archive/api-reference.md` instead) | — |
| **Stale code** (from the old architecture) | `interfaces/query-understanding/*`, `interfaces/chat/chat-provider.interface.ts` (check), `services/knowledge/embeddings/local-reranker.service.ts`, `LOCAL_RERANKER_MODEL` / `RERANKER_ENABLED` env | Dropped | — |

## 2. Stays: the chat microservice

| Part | Files | Notes |
|---|---|---|
| **Chat pipeline** | `services/chat/**` (preprocess, retrieval, prompt, generation, grounding, post-process, DB lookups) | The core |
| **Embeddings** | `services/knowledge/embeddings/local-embedding.service.ts`, `utils/local-model-files.ts` | MiniLM, local model in `models/` |
| **Catalog + vectors** | `repositories/catalog/*` (match, facts, catalog-query, catalog), `repositories/rag/vector.repository.ts` | Postgres + pgvector |
| **LLM gateways** | `gateways/llm/*` | Could trim to the providers in use: **cloudflare** (main), **sarvam**, **groq** (fallback). Unused: ollama, gemini, openrouter, mistral |
| **Plumbing** | `config/env.ts`, `config/database.ts`, `logger/*` (pipeline trace), `exceptions/*`, `utils/text.ts`, `utils/api-response.ts`, `utils/async-handler.ts`, `middleware/common/*` (request id, errors), `middleware/validation/*`, `app.ts`, `server.ts`, `constants` | Trimmed to what the chat endpoint needs |
| **New API surface** | one route, e.g. `POST /v1/answer` `{ query, history }` → `TurnOutcome` (answer, sources, metadata, status); optional SSE later | Replaces `/chat/:id/stream`; the microservice no longer knows about conversations or users |
| **Prisma models that stay** | Movie, MovieAlias, Genre, MovieGenre, Person, MoviePerson, Award, MovieAward, KnowledgeDocument, KnowledgeChunk | The data the pipeline reads |
| **Intent model** | `models/intent` | Kept per the architecture, not wired yet |

## 3. Decide: the knowledge base side (feeds chat, but isn't chat)

These build and maintain the Postgres data the pipeline reads. Firebase can't replace pgvector or the catalog cheaply, so these either stay with the microservice (as admin-only endpoints) or become a separate ingestion tool.

| Part | Files | Options |
|---|---|---|
| **Wikipedia ingestion** (CSV of titles → fetch → parse → chunk → embed → store) | `services/knowledge/wikipedia/*`, `gateways/wikipedia/*`, `repositories/catalog/catalog-writer.repository.ts`, `services/admin/ingestion-job.service.ts` | **A.** keep in the microservice behind admin endpoints · **B.** a separate CLI/worker, run by hand · **C.** Cloud Run job |
| **Job queue** (BullMQ + Redis worker for ingestion) | `queues/*`, `workers/*`, `config/redis.ts` | Needed only if ingestion stays async. Otherwise Cloud Tasks, or drop Redis entirely |
| **KB transfer** (export/import a Postgres archive of the knowledge base) | `services/admin/knowledge-base-archive.service.ts`, `knowledge-base-transfer.service.ts`, `middleware/knowledge-base-upload.ts` | Keep (files could go to **Cloud Storage** instead of local disk) or drop in favour of `pg_dump` |
| **CSV manifest rules** (`packages/csv-manifest`, already deleted, still imported in 4 files) | `routes/admin`, `ingestion-job.service.ts`, `wikipedia.service.ts`, `csv-ingestion.service.ts` | Inline the few helpers, or drop with ingestion |
| **Prisma models** | IngestionJob, IngestionJobLog, Job, KnowledgeBaseTransferJob, MediaWikiApiCache, MovieEmbedding (check use) | Follow the choice above |

## 4. Decide: chat tooling (not runtime)

| Part | Files | Notes |
|---|---|---|
| **Debug endpoints** (preprocess / prompt / generate / postprocess, dev only) | `routes/debug`, `controllers/debug`, `dto/debug` | Useful for tuning the pipeline; chat-only |
| **Offline evaluation** (1,741 lines) | `evaluation/*`, `evaluation.thresholds.json` | Old deterministic evaluation; the question-test runner it complemented is already deleted |
| **Smoke runner** | `smoke/*` | Its dataset lived in the deleted `tests/` / `docs` folders; check before keeping |

## Already broken (from earlier deletions)

These get fixed as part of this step, whatever the choices above:
- `@moviechat/csv-manifest` imports;
- `package.json` scripts pointing at `scripts/`, `tests/` and `storage/`;
- the Dockerfile (`scripts/download-models.ts`, `docker-entrypoint.sh`);
- `docker-compose.yml` (`storage-init`);
- `tsconfig.json`, `eslint.config.js` and `vitest.config.ts` including `tests/` and `scripts/`.
