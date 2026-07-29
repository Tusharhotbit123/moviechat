# MovieChat Backend

The backend is the API and AI pipeline for MovieChat. It is built with Express,
TypeScript, PostgreSQL, PGVector, Redis, BullMQ, Prisma, local Transformers.js
models, and configurable LLM providers.

For full project setup, start with the [root README](../README.md).

## Quick start

```bash
cp .env.example .env
pnpm install
pnpm download-models
pnpm prisma:generate
pnpm dev
```

For the included Docker services, set these values in `.env`:

```dotenv
DATABASE_URL=postgresql://moviechat:moviechat@localhost:5434/moviechat?schema=public
REDIS_URL=redis://localhost:6380
```

`pnpm dev` starts PostgreSQL, Redis, the API, and the worker. The API listens on
`http://localhost:4000`, and its health check is
`http://localhost:4000/health/live`.

## Documentation

- [Documentation index](docs/README.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Chat pipeline](docs/CHAT_PIPELINE.md)
- [API](docs/API.md)
- [Configuration](docs/CONFIGURATION.md)
- [Knowledge ingestion](docs/INGESTION.md)
- [Evaluation](docs/EVALUATION.md)
- [Deployment](docs/DEPLOYMENT.md)

## Main commands

| Command                | Purpose                                       |
| ---------------------- | --------------------------------------------- |
| `pnpm dev`             | Start local infrastructure, API, and worker   |
| `pnpm download-models` | Download local query-analysis models          |
| `pnpm seed:admin`      | Create or update the configured administrator |
| `pnpm build`           | Build the production server                   |
| `pnpm typecheck`       | Check strict TypeScript                       |
| `pnpm lint`            | Run ESLint                                    |
| `pnpm test`            | Run the complete test suite                   |
| `pnpm evaluate:ci`     | Run the deterministic quality gate            |
| `pnpm smoke`           | Run the live pipeline smoke scenarios         |
