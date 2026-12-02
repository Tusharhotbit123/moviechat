# MovieChat

MovieChat is a proof of concept for answering movie questions from a knowledge base built from Wikipedia. The
backend is a small, stateless chat API: one question plus earlier messages in, one grounded answer with sources out.

| Folder     | What it is                                                                          |
| ---------- | ----------------------------------------------------------------------------------- |
| `backend`  | Express + TypeScript chat API, the answer pipeline and Wikipedia ingestion        |
| `frontend` | Next.js (App Router) chat client; calls `POST /api/chat` directly, conversations kept in the browser |
| `docs`     | Pipeline, guides, testing, plans and bug reports; see [Docs](#docs) below |

## Backend

- PostgreSQL with PGVector, accessed through Drizzle (schema and migrations in `backend/drizzle`)
- A local Transformers.js embedding model (`backend/models`) for retrieval
- An OpenAI-compatible answer model from Cloudflare Workers AI, Sarvam or Groq, with an optional fallback model

### Setup

Running MovieChat on your own computer takes five steps. Run each command from the folder it names.

**1. Install the tools.** You need [Node.js](https://nodejs.org) 22 or newer and pnpm 11 (after installing Node, run
`corepack enable` and pnpm becomes available). You also need Docker with Docker Compose for the database.

**2. Start a database.** MovieChat keeps its movies, text and search vectors in PostgreSQL. From the project's top
folder:

```bash
docker compose up -d    # local dev database only: PostgreSQL with PGVector on port 5434
```

This matches the `DATABASE_URL` in `backend/.env.example`, so you don't have to change it.

**3. Fill in the settings.** Copy the example settings file and open the copy:

```bash
cd backend
cp .env.example .env.local
```

In `.env.local`:
- set `NODE_ENV=development` (loading movies only works outside production);
- set `ANSWER_URL`, `ANSWER_API_KEY` and `ANSWER_MODEL` to the AI service that writes the answers (any
  OpenAI-compatible one, such as Cloudflare Workers AI or Groq; the file shows examples);
- fill in the `FALLBACK_*` lines for a backup service, or leave all three empty.

**4. Download the local model.** Search uses a small AI model (`Xenova/all-MiniLM-L6-v2`, about 23 MB) that runs on
your computer and turns text into vectors. It isn't in git, and the server never downloads it by itself, so fetch it
once:

```bash
pnpm install
pnpm model:download     # saves the files to backend/models/Xenova/all-MiniLM-L6-v2
```

The command skips files that are already there. If the server later says the model is missing, run it again.

**5. Start the backend and the chat page.**

```bash
pnpm dev                # sets up the database tables, then starts the API on http://localhost:4000
```

In a second terminal:

```bash
cd frontend
pnpm install
pnpm dev                # chat page on http://localhost:3000
```

The chat page talks to `http://localhost:4000` unless you set `NEXT_PUBLIC_CHAT_URL`. The knowledge base starts
empty, so load some movies next.

### Loading movies

With the backend running, send a CSV of movies from the project's top folder. The 100 test movies are ready to use:

```bash
curl -X POST http://localhost:4000/api/ingest -H 'content-type: text/csv' \
  --data-binary @docs/testing/test-cases/movies.csv
```

It answers straight away and loads the movies from Wikipedia in the background. The backend's terminal shows a
summary when it's done. See [`docs/guides/ingesting-movies.md`](docs/guides/ingesting-movies.md) for the CSV format.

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

## Docs

| Doc | What it covers |
| --- | --- |
| [`docs/pipeline/message-response-cycle.md`](docs/pipeline/message-response-cycle.md) | How one chat message becomes an answer |
| [`docs/pipeline/retrieval-architecture.md`](docs/pipeline/retrieval-architecture.md) | How evidence is found and checked |
| [`docs/guides/ingesting-movies.md`](docs/guides/ingesting-movies.md) | Loading movies from Wikipedia |
| [`docs/testing/`](docs/testing/) | Question coverage, test cases and benchmark batches |
| [`docs/plans/`](docs/plans/) | Planned changes not built yet |
| [`docs/bugs/`](docs/bugs/README.md) | Root-cause reports per benchmark run |
| [`docs/archive/`](docs/archive/) | Old reports and finished plans |
