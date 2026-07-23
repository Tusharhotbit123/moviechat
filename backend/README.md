# MovieChat Backend

A standalone, production-oriented Express + TypeScript modular monolith for AI-assisted movie discovery. It uses Prisma/PostgreSQL with pgvector, Redis, BullMQ, Passport JWT authentication, Groq query planning and grounded chat inference, local retrieval vectors, and TMDB.

## Quick start

```bash
cp .env.example .env
pnpm install
pnpm prisma:generate
psql "$DATABASE_URL" -f prisma/vector-indexes.sql
pnpm dev
```

`pnpm dev` starts PostgreSQL and Redis, applies pending migrations, and runs both the API and BullMQ worker in watch mode. The API is at `http://localhost:4000/api/v1`, Swagger UI at `/docs`, and liveness at `/health/live`.

## AI configuration

Query planning and response generation use separate Groq models through one shared client and `GROQ_API_KEY`. Non-obvious queries use `GROQ_PLANNER_MODEL` (default `llama-3.1-8b-instant`) with temperature `0`, JSON-object mode, and strict Zod `QueryPlan` validation. `GROQ_PLANNER_TIMEOUT_MS` controls planner timeout independently.

After retrieval, final grounded responses use the separate `GROQ_CHAT_MODEL`. Planner output is never presented as an answer or treated as movie facts.

### Query understanding

Every chat request produces one validated `QueryPlan`. Obvious greetings, comparisons, recommendations, catalog lists, and aggregate requests are handled by local heuristics. All other requests use the lightweight Groq planner. Transient failures and malformed output are retried once; persistent failures use a minimal heuristic retrieval plan unless the query contains a genuinely unresolved reference.

The plan contains `intent`, `entities`, `section`, `filters`, `retrievalStrategy`, `needsClarification`, and `rewrittenQuery`. Retrieval and response prompting consume this plan rather than independently interpreting the raw query. `llama-3.1-8b-instant` is reserved for planning; `GROQ_CHAT_MODEL` generates user-facing answers.

Each plan also contains a backward-compatible `executionPlan.operations` array with `VECTOR_SEARCH`, `ENTITY_LOOKUP`, `CATALOG_SCAN`, `METADATA_FILTER`, `SORT`, `LIMIT`, `COUNT`, and `GROUP_BY`. Schema rules prevent catalog enumeration, filtering, counting, sorting, and grouping plans from using vector search.

`ConversationManagerService` owns the request lifecycle behind the API-compatible `ChatService` façade. `ExecutionEngine` is its sole runtime entry point after planning. It dispatches operations through injected `CatalogExecutor`, `VectorExecutor`, and `HybridExecutor` plugins and returns a common evidence model containing `structuredData`, `documents`, and execution `metadata`. Catalog access is isolated behind `CatalogRepository` and backed by normalized PostgreSQL movie, genre, person, role, and award relations. `VectorExecutor` owns the unchanged PGVector retrieval flow, and hybrid searches constrain semantic evidence to catalog candidate movie IDs. `AdaptiveRetrievalService` remains only as a deprecated compatibility façade.

Wikipedia ingestion parses each article into one canonical movie model before persistence. The catalog upsert and knowledge chunk replacement share a transaction after embeddings are generated, making reruns idempotent and keeping `knowledge_documents.movie_id` synchronized with the relational catalog. Existing people, genres, and awards are reused by their unique names.

After execution, `EvidenceAggregator` combines catalog and semantic results into provenance-preserving evidence, removes duplicates, and assigns confidence from retrieval, structured, entity, and reranker signals. The pluggable reranker uses local embedding similarity with a deterministic heuristic fallback. `ContextBuilder` merges neighboring chunks, groups evidence by movie, prioritizes confidence, and enforces a bounded context window before Groq answer generation. Catalog-filtered hybrid requests restrict PGVector search to candidate movie IDs and never widen an empty candidate set to the full corpus.

Execution plans, catalog operations, vector results, and complete retrieval results are cached in Redis. Cache keys include the current ingestion version derived from persisted knowledge-document updates. Retrieval logs and stored message metadata include planner, execution, catalog, vector, hybrid, and reranker latency, retrieved/final evidence counts, context size, estimated tokens, retrieval strategy, and execution plan.

Conversations persist a private `ConversationState` containing ordered active entities, the active movie and topic, actual evidence sections, ordered recommendation and assistant-introduced movie lists, compared movies, and the last `QueryPlan`. State is committed after each successful response, including assistant-selected recommendations grounded in retrieved candidates. Follow-up turns are planned from the current query, structured state, and recent user/assistant messages; the current request determines intent while state resolves omitted references. Topic continuity distinguishes evaluations of an ending from evaluations of the whole movie and maps ENDING to PLOT/THEMES, movie quality to RECEPTION/LEGACY, characters to CAST/PLOT, director to SUMMARY, and soundtrack to MUSIC. The state is stored separately from the public conversation representation.

## Commands

| Command               | Purpose                     |
| --------------------- | --------------------------- |
| `pnpm dev`            | Infrastructure, API, worker |
| `pnpm dev:api`        | Watch-mode API only         |
| `pnpm dev:worker`     | Watch-mode worker only      |
| `pnpm worker`         | All queue consumers         |
| `pnpm build`          | Production TypeScript build |
| `pnpm typecheck`      | Strict type validation      |
| `pnpm lint`           | ESLint                      |
| `pnpm test`           | Vitest suite                |
| `pnpm evaluate`       | Retrieval quality evaluation |
| `pnpm prisma:migrate` | Development migration       |

## Retrieval evaluation

Run the production planner, entity resolver, retrieval pipeline, and grounded answer generator
against the versioned evaluation dataset:

```bash
pnpm evaluate
```

The command creates a fresh isolated conversation for every case, replays prior user turns through
the production conversational pipeline, and prints aggregate planner, entity, retrieval, memory,
grounding, fallback, latency, and chunk metrics. Detailed reports are written to
`evaluation/reports/latest.json` and `evaluation/reports/latest.md`.

A different compatible dataset or either output path can be supplied without changing the runner:

```bash
pnpm evaluate -- \
  --dataset evaluation/my-dataset.json \
  --output evaluation/reports/my-run.json \
  --markdown evaluation/reports/my-run.md
```

Categorized datasets use the schema documented by
`evaluation/conversation-evaluation-200.json`. Each case defines its initial conversation, final
query, expected resolved entities, evidence sections, execution plan, retrieval scope, and semantic
behavior. Additional 500- or 1000-case datasets require no runner changes.

Evaluation never compares exact LLM prose. A semantic judge checks behavioral assertions,
forbidden claims, and whether factual claims are grounded in the retrieved evidence. Failures do
not stop the remaining cases and include full turn traces and a root-cause classification.

## Centralized MVC structure

The codebase is organized by architectural layer. Domain subfolders such as `auth`, `chat`, `movies`, and `conversations` live beneath centralized `controllers`, `services`, `repositories`, `routes`, `dto`, and `interfaces` folders. Cross-cutting middleware is similarly grouped into `auth`, `common`, `security`, and `validation`.

Every source folder has an `index.ts` barrel, and application imports use the `@/*` alias instead of directory traversal. The production build rewrites aliases into Node-compatible relative paths. Controllers handle HTTP only, services own business rules, and repositories are the sole persistence layer. Provider interfaces isolate TMDB, Groq, vector retrieval, caching, and document sources.

The inference boundary follows the same centralized structure: Groq contracts live in `interfaces/llm`, the SDK adapter lives in `gateways/llm`, and LLM/query orchestration lives in `services/llm`, `services/chat`, and `services/query-understanding`. There is no parallel feature-module tree.

Supported APIs include authentication/rotation, current-user profile and devices, conversations, SSE chat, TMDB movie/TV/person discovery, hybrid knowledge search, and privileged job dispatch. Admin job dispatch requires `ADMIN` or `SUPER_ADMIN`.

## Security and operations

Passwords use Argon2id. Access JWTs are short-lived. Every refresh rotates and its SHA-256 hash—not the bearer token—is stored. Reuse revokes its token family. Helmet, bounded bodies, allowlisted CORS, rate limits, request IDs, redacted structured logs, strict DTOs, Prisma parameterization, and retrieved-context prompt boundaries are enabled.

Set distinct 32+ character JWT secrets and inject secrets through the deployment platform. Terminate TLS at the load balancer. In multi-instance production, replace the default rate-limit memory store with a Redis-backed store. Apply `prisma/vector-indexes.sql` after migrations. Back up PostgreSQL and Redis according to recovery objectives.

See [Architecture](docs/ARCHITECTURE.md), [API](docs/API.md), and [Deployment](docs/DEPLOYMENT.md).
