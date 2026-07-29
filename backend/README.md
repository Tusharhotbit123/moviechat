# MovieChat Backend

A standalone, production-oriented Express + TypeScript modular monolith for AI-assisted movie discovery. It uses Prisma/PostgreSQL with pgvector, Redis, BullMQ, Passport JWT authentication, Groq query planning and grounded chat inference, local retrieval vectors, and TMDB.

## Quick start

```bash
cp .env.example .env
pnpm install
pnpm download-models
pnpm prisma:generate
psql "$DATABASE_URL" -f prisma/vector-indexes.sql
pnpm dev
```

`pnpm dev` starts PostgreSQL and Redis, applies pending migrations, and runs both the API and BullMQ worker in watch mode. The API is at `http://localhost:4000/api/v1`, Swagger UI at `/docs`, and liveness at `/health/live`.

All chat requests are saved to the single `logs/chat.jsonl` file. Every record
retains its Request ID, keeping each trace identifiable from `REQUEST START`
through preprocessing, analysis, planning, retrieval, context, prompt metadata,
generation, the user/assistant conversation record, failures, and
`REQUEST COMPLETE`. Startup, worker, and unrelated HTTP logs are excluded.
Low-level processor events, classifier rankings, provider diagnostics, and
duplicate access logs are also filtered out.
Configure the file with `LOG_FILE_PATH`, or disable persistence with
`LOG_FILE_ENABLED=false`.

`pnpm download-models` is a one-time online setup step. It downloads the
Transformers.js-compatible intent model into `models/intent` and emotion model
into `models/emotion`. Existing valid model snapshots are skipped. At runtime,
Transformers.js uses `local_files_only: true` with remote model access disabled,
so the API can start and analyze queries without contacting Hugging Face.

Startup validates both local snapshots, including their configuration,
tokenizer, and quantized ONNX files. If either snapshot is absent or incomplete,
startup stops and instructs the operator to run `pnpm download-models`.

## AI configuration

Query planning and response generation use the shared `LLMGateway` contract and
`LLMFactory`. Planner and answer providers/models are independently configured
through `PLANNER_PROVIDER`, `PLANNER_MODEL`, `ANSWER_PROVIDER`, and
`ANSWER_MODEL`. See [docs/LLM_PROVIDERS.md](docs/LLM_PROVIDERS.md).

After retrieval, final grounded responses use the configured Groq chat model. Planner output is never presented as an answer or treated as movie facts.

### Query understanding

Every chat request produces one validated `QueryPlan`. Obvious greetings, comparisons, recommendations, catalog lists, and aggregate requests are handled by local heuristics. All other requests use the lightweight Groq planner. Transient failures and malformed output are retried once; persistent failures use a minimal heuristic retrieval plan unless the query contains a genuinely unresolved reference.

The plan contains `intent`, `entities`, `section`, `filters`,
`retrievalStrategy`, `needsClarification`, and `rewrittenQuery`. Retrieval and
response prompting consume this plan rather than independently interpreting
the raw query.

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
| `pnpm smoke`          | Developer conversational smoke tests |
| `pnpm tmdb:health`    | Diagnose TMDB DNS, HTTPS, and authentication |
| `pnpm download-models` | Download and validate local query-analysis models |
| `pnpm prisma:migrate` | Development migration       |

## Developer smoke tests

Run ten focused conversational scenarios through the production planner, entity resolver,
execution engine, retrieval pipeline, answer generator, and ConversationState service:

```bash
pnpm smoke
```

Every scenario starts with fresh state and runs sequentially. The suite validates planner shape,
resolved entities, retrieval, conversation continuity, and simple grounding constraints without
using an LLM judge. It stops on the first failure and is intended to complete in about one minute.

Scenarios live in `smoke/scenarios.json`; add structured expectations there as development needs
grow. The runner and production adapter are separate so a larger benchmark can be added later
without changing the MovieChat pipeline.

## TMDB connectivity troubleshooting

MovieChat uses `api.themoviedb.org` for discovery. Some router or ISP DNS
resolvers return an unreachable address for that hostname. The typical symptom
is a connection timeout with no HTTP status even though general internet access
works.

Run the project diagnostic first:

```bash
pnpm tmdb:health
```

It prints resolved IP addresses, tests HTTPS and TLS, validates the configured
TMDB token, and classifies failures as DNS, TCP timeout, TLS, authentication, or
HTTP errors.

Compare system and public DNS answers:

```bash
getent ahosts api.themoviedb.org
curl -sS 'https://dns.google/resolve?name=api.themoviedb.org&type=A'
```

On NetworkManager-based Linux systems, persist Cloudflare DNS on the active
connection (replace `<connection>` with the value from `nmcli connection show
--active`):

```bash
nmcli connection modify '<connection>' \
  ipv4.ignore-auto-dns yes \
  ipv4.dns '1.1.1.1 1.0.0.1 8.8.8.8 8.8.4.4'
nmcli device reapply '<device>'
```

Verify HTTPS independently of the application:

```bash
curl -sS --max-time 10 \
  -H "Authorization: Bearer $TMDB_API_TOKEN" \
  https://api.themoviedb.org/3/configuration
```

- `DNS_RESOLUTION`: configure Cloudflare or Google DNS and flush the local DNS
  cache.
- `TCP_TIMEOUT`: compare public DNS results, then check VPN, firewall, router,
  or ISP interception.
- `TLS_FAILURE`: check system time, CA certificates, and HTTPS inspection.
- `AUTHENTICATION`: use the TMDB v4 API read-access token.
- `HTTP_ERROR`: check TMDB availability, rate limits, and `TMDB_BASE_URL`.

Compose services explicitly use Cloudflare DNS with Google fallback so their
resolution behavior remains consistent with the host.

## Centralized MVC structure

The codebase is organized by architectural layer. Domain subfolders such as `auth`, `chat`, `movies`, and `conversations` live beneath centralized `controllers`, `services`, `repositories`, `routes`, `dto`, and `interfaces` folders. Cross-cutting middleware is similarly grouped into `auth`, `common`, `security`, and `validation`.

Every source folder has an `index.ts` barrel, and application imports use the `@/*` alias instead of directory traversal. The production build rewrites aliases into Node-compatible relative paths. Controllers handle HTTP only, services own business rules, and repositories are the sole persistence layer. Provider interfaces isolate TMDB, Groq, vector retrieval, caching, and document sources.

The inference boundary follows the same centralized structure: Groq contracts live in `interfaces/llm`, the SDK adapter lives in `gateways/llm`, and LLM/query orchestration lives in `services/llm`, `services/chat`, and `services/query-understanding`. There is no parallel feature-module tree.

Supported APIs include authentication/rotation, current-user profile and devices, conversations, SSE chat, TMDB movie/TV/person discovery, hybrid knowledge search, and privileged job dispatch. Admin job dispatch requires `ADMIN` or `SUPER_ADMIN`.

## Security and operations

Passwords use Argon2id. Access JWTs are short-lived. Every refresh rotates and its SHA-256 hash—not the bearer token—is stored. Reuse revokes its token family. Helmet, bounded bodies, allowlisted CORS, rate limits, request IDs, redacted structured logs, strict DTOs, Prisma parameterization, and retrieved-context prompt boundaries are enabled.

Set distinct 32+ character JWT secrets and inject secrets through the deployment platform. Terminate TLS at the load balancer. In multi-instance production, replace the default rate-limit memory store with a Redis-backed store. Apply `prisma/vector-indexes.sql` after migrations. Back up PostgreSQL and Redis according to recovery objectives.

See [Architecture](docs/ARCHITECTURE.md), [API](docs/API.md), and [Deployment](docs/DEPLOYMENT.md).
