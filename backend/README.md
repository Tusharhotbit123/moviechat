# MovieChat Backend

A standalone, production-oriented Express + TypeScript modular monolith for AI-assisted movie discovery. It uses Prisma/PostgreSQL with pgvector, Redis, BullMQ, Passport JWT authentication, Groq chat inference, local retrieval vectors, and TMDB.

## Quick start

```bash
cp .env.example .env
pnpm install
pnpm prisma:generate
psql "$DATABASE_URL" -f prisma/vector-indexes.sql
pnpm dev
```

`pnpm dev` starts PostgreSQL and Redis, applies pending migrations, and runs both the API and BullMQ worker in watch mode. The API is at `http://localhost:4000/api/v1`, Swagger UI at `/docs`, and liveness at `/health/live`.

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
| `pnpm prisma:migrate` | Development migration       |

## Centralized MVC structure

The codebase is organized by architectural layer. Domain subfolders such as `auth`, `chat`, `movies`, and `conversations` live beneath centralized `controllers`, `services`, `repositories`, `routes`, `dto`, and `interfaces` folders. Cross-cutting middleware is similarly grouped into `auth`, `common`, `security`, and `validation`.

Every source folder has an `index.ts` barrel, and application imports use the `@/*` alias instead of directory traversal. The production build rewrites aliases into Node-compatible relative paths. Controllers handle HTTP only, services own business rules, and repositories are the sole persistence layer. Provider interfaces isolate TMDB, Groq, vector retrieval, caching, and document sources.

Supported APIs include authentication/rotation, current-user profile and devices, conversations, SSE chat, TMDB movie/TV/person discovery, hybrid knowledge search, and privileged job dispatch. Admin job dispatch requires `ADMIN` or `SUPER_ADMIN`.

## Security and operations

Passwords use Argon2id. Access JWTs are short-lived. Every refresh rotates and its SHA-256 hash—not the bearer token—is stored. Reuse revokes its token family. Helmet, bounded bodies, allowlisted CORS, rate limits, request IDs, redacted structured logs, strict DTOs, Prisma parameterization, and retrieved-context prompt boundaries are enabled.

Set distinct 32+ character JWT secrets and inject secrets through the deployment platform. Terminate TLS at the load balancer. In multi-instance production, replace the default rate-limit memory store with a Redis-backed store. Apply `prisma/vector-indexes.sql` after migrations. Back up PostgreSQL and Redis according to recovery objectives.

See [Architecture](docs/ARCHITECTURE.md), [API](docs/API.md), and [Deployment](docs/DEPLOYMENT.md).
