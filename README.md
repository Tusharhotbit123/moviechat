# MovieChat

MovieChat is a full-stack movie discovery and conversational search application.
It combines a React chat client, a separate administration dashboard, and a
modular TypeScript backend with deterministic query processing, local
Transformers.js classification, hybrid retrieval, and pluggable LLM providers.

Repository: [Tusharhotbit123/moviechat](https://github.com/Tusharhotbit123/moviechat)

## Applications

| Application | Purpose                                                            | Local URL               |
| ----------- | ------------------------------------------------------------------ | ----------------------- |
| `frontend`  | User authentication, conversations, and streaming chat             | `http://localhost:3000` |
| `admin`     | Operations, ingestion, documents, movies, cache, and chat history  | `http://localhost:3001` |
| `backend`   | API, chat pipeline, persistence, retrieval, and background workers | `http://localhost:4000` |

The frontend and admin applications are React, TypeScript, and Vite projects.
Both use the backend API at `http://localhost:4000/api/v1`.

## Backend architecture

The backend is an Express and TypeScript modular monolith. HTTP controllers
delegate to stateless services, repositories own persistence, and provider
interfaces isolate external systems.

Core infrastructure:

- PostgreSQL with Prisma and PGVector
- Redis with BullMQ workers
- Local Transformers.js intent, emotion, and retrieval embedding models
- Configurable Ollama, Groq, Gemini, and OpenRouter generation providers
- TMDB and knowledge-ingestion integrations

### Chat pipeline

Every chat turn follows one orchestrated pipeline:

```text
User request
    ↓
1. Query Preprocessing
    ↓
2. Conversation Resolution
    ↓
3. Query Analysis
    ↓
4. Task Planning
    ↓
5. Retrieval
    ↓
6. Context Assembly
    ↓
7. Prompt Assembly
    ↓
8. LLM Generation
    ↓
9. Response Post Processing
    ↓
Streaming response
```

1. **Query Preprocessing** deterministically normalizes Unicode, whitespace,
   casing, contractions, slang, repeated characters, and punctuation. It
   produces immutable canonical, complete-token, and semantic-token forms while
   preserving the original query.
2. **Conversation Resolution** deterministically replaces pronouns and implicit
   follow-ups with typed entities from conversation state. Ambiguous references
   are reported instead of guessed.
3. **Query Analysis** is the single semantic owner. Local Transformers.js
   models classify intent and emotion; deterministic analyzers produce task,
   sentiment, entities, constraints, retrieval strategy, and confidence.
4. **Task Planning** converts the immutable analysis into executable operations.
   It does not reinterpret the query.
5. **Retrieval** executes only the selected strategy using PGVector semantic
   search, keyword search, exact lookup, or conversation memory. Results are
   fused, deduplicated, ranked, and limited.
6. **Context Assembly** combines retrieved evidence, conversation memory, and
   verified metadata into attributed structured blocks without rewriting or
   summarizing source content.
7. **Prompt Assembly** deterministically selects a predefined template and
   injects only the required context.
8. **LLM Generation** sends the assembled prompt through the configured provider
   abstraction. It owns generation, streaming, retries, timeouts, and failover,
   but no retrieval or business logic.
9. **Response Post Processing** normalizes the generated answer, validates
   formatting, attaches citations and sources, and produces the API response.

The production chat endpoint is authenticated and streams responses from:

```text
POST /api/v1/chat/:conversationId/stream
```

## Local setup

The setup below assumes no prior knowledge of the project. Commands shown in the
same code block should be run one after another. Keep the backend, frontend, and
admin processes running in separate terminal windows.

### Prerequisites

Install these tools before cloning the project:

- [Git](https://git-scm.com/downloads)
- [Node.js 22 or newer](https://nodejs.org/)
- [Docker Desktop](https://www.docker.com/products/docker-desktop/) or Docker
  Engine with Docker Compose

Install pnpm after installing Node.js:

```bash
npm install --global pnpm@11.9.0
```

Confirm that everything is available:

```bash
git --version
node --version
pnpm --version
docker --version
docker compose version
```

Node should report version 22 or newer. Docker Desktop must be open and running
before starting the backend.

### 1. Clone the repository

Open a terminal and run:

```bash
git clone https://github.com/Tusharhotbit123/moviechat.git
cd moviechat
```

All remaining paths and commands assume this terminal is inside the newly
created `moviechat` directory.

### 2. Install and configure the backend

```bash
cd backend
cp .env.example .env
pnpm install
```

The `.env` file controls local configuration and secrets. Open
`backend/.env` in a text editor and change its database and Redis lines to:

```dotenv
DATABASE_URL=postgresql://moviechat:moviechat@localhost:5434/moviechat?schema=public
REDIS_URL=redis://localhost:6380
```

Docker exposes PostgreSQL on port `5434` and Redis on port `6380`, which is why
these values differ from their internal container ports.

Replace the two JWT secrets with different random strings containing at least
32 characters. On macOS or Linux, generate each value with:

```bash
openssl rand -hex 32
```

Then set the administrator login you want to use:

```dotenv
JWT_ACCESS_SECRET=paste-the-first-generated-value-here
JWT_REFRESH_SECRET=paste-the-second-generated-value-here
ADMIN_SEED_EMAIL=admin@moviechat.ai
ADMIN_SEED_PASSWORD=replace-with-a-strong-password
```

Save and close `.env`.

### 3. Configure Groq and the local analysis models

MovieChat uses local analysis/retrieval models plus an answer model:

- Transformers.js models understand intent and emotion and create retrieval embeddings.
- Groq generates the final answer.

Create a Groq API key at [console.groq.com/keys](https://console.groq.com/keys).
Then set these values in `backend/.env`:

```dotenv
ANSWER_PROVIDER=groq
ANSWER_MODEL=llama-3.3-70b-versatile
GROQ_API_KEY=paste-your-groq-api-key-here
```

The API key is a secret. Do not commit `backend/.env` or share the key.

Download the Transformers.js models and generate the database client:

```bash
pnpm download-models
pnpm prisma:generate
```

The model download can take several minutes and requires internet access only
the first time. Later application runs load these models from
`backend/models` without contacting Hugging Face.

Groq is recommended because it requires no large local generation model and is
simple to run on most computers.

To run generation locally instead, install
[Ollama](https://ollama.com/download), download its model, and change the
provider settings in `backend/.env`:

```bash
ollama pull qwen2.5:3b
```

```dotenv
ANSWER_PROVIDER=ollama
ANSWER_MODEL=qwen2.5:3b
```

Run `ollama serve` if the Ollama service does not start automatically.

### 4. Start the backend

Return to the terminal inside `moviechat/backend` and run:

```bash
pnpm dev
```

This single command:

1. Starts PostgreSQL and Redis in Docker.
2. Applies database migrations.
3. Starts the API.
4. Starts the background worker.

Leave this terminal running. Startup is successful when PostgreSQL and Redis
are healthy, the worker reports that its queues are running, and the API prints
`MovieChat API listening`.

Confirm the backend from another terminal or browser:

```bash
curl http://localhost:4000/health/live
```

The expected response is:

```json
{ "status": "ok" }
```

A TMDB connectivity warning does not stop local startup. A missing local model,
database error, or Redis error does.

### 5. Create the administrator account

Open a new terminal, return to the repository, and run:

```bash
cd moviechat/backend
pnpm seed:admin
```

The command reports whether the `SUPER_ADMIN` was created or already exists.
It is safe to run repeatedly and never changes an existing administrator's
password.

### 6. Start the user frontend

Open another terminal:

```bash
cd moviechat/frontend
pnpm install
pnpm dev
```

Leave it running and open [http://localhost:3000](http://localhost:3000). The
frontend automatically uses `http://localhost:4000/api/v1`.

### 7. Start the admin dashboard

Open one more terminal:

```bash
cd moviechat/admin
cp .env.example .env
pnpm install
pnpm dev
```

Leave it running and open [http://localhost:3001](http://localhost:3001). Sign
in with the administrator email and password from `backend/.env`.

At this point, three processes should remain running:

1. Backend API and worker
2. User frontend
3. Admin dashboard

## Common setup problems

| Problem                              | What to do                                                                           |
| ------------------------------------ | ------------------------------------------------------------------------------------ |
| Docker cannot connect                | Open Docker Desktop and wait until it reports that Docker is running.                |
| PostgreSQL or Redis connection fails | Confirm `.env` uses ports `5434` and `6380`, then rerun `pnpm dev` from `backend`.   |
| “Missing local model”                | Run `pnpm download-models` from `backend`.                                           |
| Groq reports an authentication error | Confirm `GROQ_API_KEY` in `backend/.env` is valid and contains no extra spaces.      |
| Admin login fails                    | Use the password from the account's first seed; rerunning the seed never resets it.  |
| A port is already in use             | Stop the application currently using port `3000`, `3001`, `4000`, `5434`, or `6380`. |

## Local endpoints

| Endpoint          | URL                                 |
| ----------------- | ----------------------------------- |
| Frontend          | `http://localhost:3000`             |
| Admin dashboard   | `http://localhost:3001`             |
| Backend API       | `http://localhost:4000/api/v1`      |
| API documentation | `http://localhost:4000/docs`        |
| Health check      | `http://localhost:4000/health/live` |

## Validation

Run checks from the relevant application directory:

```bash
pnpm typecheck
pnpm lint
pnpm build
```

The backend also provides:

```bash
pnpm test
pnpm evaluate:ci
```

More detailed backend documentation is available in
[`backend/docs`](backend/docs).
