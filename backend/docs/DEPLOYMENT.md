# Production deployment

The included Docker Compose file is for local PostgreSQL and Redis only. Deploy
the API and worker as separate application processes.

## Required services

- Node.js 22 or newer
- PostgreSQL 17 with `vector` and `pg_trgm`
- Redis 7 or newer with persistence and authentication
- Local intent and emotion model directories
- Credentials for the selected LLM provider

## Build and migrate

```bash
pnpm install --frozen-lockfile
pnpm download-models
pnpm prisma:generate
pnpm prisma:deploy
pnpm build
```

Model download should happen during image or release preparation, not while the
application is serving traffic. Include the validated `models/intent` and
`models/emotion` directories in the runtime artifact.

## Run

Start these as separate process types:

```bash
pnpm start
pnpm worker
```

The API must run behind TLS and a reverse proxy that does not buffer
server-sent events.

## Release checklist

- Use unique production JWT secrets.
- Use TLS-enabled PostgreSQL and Redis connections.
- Set an exact production CORS allowlist.
- Keep `DEBUG_API_ENABLED=false` and `DEBUG_PIPELINE=false`.
- Run `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm evaluate:ci`.
- Run `pnpm smoke` against production-like data before release.
- Back up PostgreSQL and Redis.
- Monitor API errors, request latency, LLM latency, queue failures, database
  saturation, Redis memory, and refresh-token reuse alerts.
- Allow at least 10 seconds for graceful process termination.
