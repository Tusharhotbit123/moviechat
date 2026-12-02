# MovieChat

MovieChat is a proof of concept for answering movie questions from a knowledge base built from Wikipedia. The
backend is a small, stateless chat API: one question plus earlier messages in, one grounded answer with sources out.

| Folder     | What it is                                                                          |
| ---------- | ----------------------------------------------------------------------------------- |
| `backend`  | Express + TypeScript chat API, the answer pipeline and Wikipedia ingestion        |
| `frontend` | Next.js (App Router) chat client; calls `POST /api/chat` directly, conversations kept in the browser |
| `docs`     | Design notes; [`docs/message-response-cycle.md`](docs/message-response-cycle.md) describes the pipeline |

## Backend

- PostgreSQL with PGVector, accessed through Drizzle (schema and migrations in `backend/drizzle`)
- A local Transformers.js embedding model (`backend/models`) for retrieval
- An OpenAI-compatible answer model from Cloudflare Workers AI, Sarvam or Groq, with an optional fallback model

### Setup

You need Node.js 22+, pnpm 11 and a running PostgreSQL with the PGVector extension.

```bash
cd backend
cp .env.example .env.local   # set DATABASE_URL and the answer provider's API key
pnpm install
pnpm dev               # runs migrations, then starts the API on http://localhost:4000
```

The embedding model files must already be in `backend/models` (`MODEL_ROOT`); nothing downloads them at runtime.

### Loading movies

```bash
curl -X POST http://localhost:4000/api/ingest -H 'content-type: text/csv' --data-binary @path/to/movies.csv
```

See [`docs/ingesting-movies.md`](docs/ingesting-movies.md) for the CSV format.

### Endpoints

| Endpoint            | What it does                                                    |
| ------------------- | --------------------------------------------------------------- |
| `POST /api/chat`    | Body `{ "query": "...", "history": [{ "role", "content" }] }`; returns the answer and sources |
| `POST /api/ingest`  | Body: a movie CSV (`content-type: text/csv`); starts ingestion in the background, answers 202 |
| `GET /health/live`  | Returns `{ "status": "ok" }`                                    |

### Checks

```bash
pnpm typecheck
pnpm lint
pnpm build
pnpm smoke   # runs the chat scenarios in backend/smoke/scenarios.json
```
