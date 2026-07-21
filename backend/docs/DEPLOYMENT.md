# Deployment

1. Provision PostgreSQL 17 with `vector` and `pg_trgm`, and Redis 7+ with persistence/authentication.
2. Inject production environment variables. Use unique secrets, TLS database/Redis URLs, and an exact CORS allowlist.
3. Run `pnpm install --frozen-lockfile`, `pnpm prisma:generate`, `pnpm prisma:deploy`, and apply `prisma/vector-indexes.sql`.
4. Build with `pnpm build`; run the API with `pnpm start` and workers with `pnpm worker` as separate process types.
5. Put the API behind TLS and a proxy that supports unbuffered SSE. Configure graceful termination for at least 10 seconds.
6. Monitor structured logs, request/LLM/TMDB latency, queue failures, database saturation, Redis memory, and refresh-token reuse alerts.

The included Compose file is for local infrastructure only and deliberately does not containerize the application.
