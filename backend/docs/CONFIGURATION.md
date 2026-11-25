# Backend configuration

Copy `.env.example` to `.env` before starting the backend:

```bash
cp .env.example .env
```

The application validates configuration during startup and stops with a clear
error when a required value is missing.

## Required local values

The included Docker Compose file exposes PostgreSQL and Redis on these host
ports:

```dotenv
DATABASE_URL=postgresql://moviechat:moviechat@localhost:5434/moviechat?schema=public
REDIS_URL=redis://localhost:6380
```

Use different random values of at least 32 characters:

```dotenv
JWT_ACCESS_SECRET=replace-with-a-long-random-value
JWT_REFRESH_SECRET=replace-with-another-long-random-value
```

The frontend and admin dashboard are allowed by default:

```dotenv
CORS_ORIGINS=http://localhost:3000,http://localhost:3001,https://admin.moviechatdev.hotbit.tusharsharma.me,https://moviechatdev.hotbit.tusharsharma.me
```

## Local Transformers.js models

Intent and retrieval embedding models are stored under `MODEL_ROOT`:

```dotenv
MODEL_ROOT=./models
INTENT_MODEL_PATH=intent
LOCAL_EMBEDDING_MODEL=Xenova/all-MiniLM-L6-v2
```

Install them once:

```bash
pnpm download-models
```

At runtime, Transformers.js uses local files only. Missing or incomplete model
directories fail startup; the application never downloads a model
automatically.

## LLM providers

Answer generation supports `groq`, `ollama`, `gemini`, and `openrouter`.
Query analysis and task planning do not use the answer provider.

OpenRouter with Meta Llama 3.3 70B Instruct is the configured setup:

```dotenv
ANSWER_PROVIDER=openrouter
ANSWER_MODEL=meta-llama/llama-3.3-70b-instruct
OPENROUTER_API_KEY=your-key
OPENROUTER_BASE_URL=https://openrouter.ai/api/v1
```

For fully local generation with Ollama:

```dotenv
ANSWER_PROVIDER=ollama
ANSWER_MODEL=qwen2.5:3b
OLLAMA_BASE_URL=http://localhost:11434
```

Install the Ollama model with `ollama pull qwen2.5:3b`.

For OpenRouter generation with Meta Llama 3.3 70B Instruct:

```dotenv
ANSWER_PROVIDER=openrouter
ANSWER_MODEL=meta-llama/llama-3.3-70b-instruct
OPENROUTER_API_KEY=your-key
OPENROUTER_BASE_URL=https://openrouter.ai/api/v1
```

OpenRouter uses its OpenAI-compatible
`https://openrouter.ai/api/v1/chat/completions` endpoint. It is selectable but
does not replace Groq or become an automatic fallback.

API keys are required only for selected hosted providers:

- `GROQ_API_KEY`
- `GEMINI_API_KEY`
- `OPENROUTER_API_KEY`

## Debugging and logs

Detailed debug APIs and pipeline traces are disabled by default:

```dotenv
DEBUG_API_ENABLED=false
DEBUG_PIPELINE=false
```

Enable them only in local development. Debug APIs are never mounted in
production.

Container logs are written to stdout and stderr for collection by Docker:

```dotenv
LOG_FILE_ENABLED=false
LOG_LEVEL=info
LOG_PRETTY=true
LOG_REQUEST_CYCLE_ONLY=true
```

`LOG_REQUEST_CYCLE_ONLY` keeps major request stages and failures while excluding
health-check and low-level processor noise. Secrets, vectors, embeddings, and
full prompts remain redacted. Follow container output with
`docker compose logs -f api worker`.

## Administrator account

Configure the default administrator credentials:

```dotenv
ADMIN_SEED_EMAIL=admin@moviechat.ai
ADMIN_SEED_PASSWORD=use-a-strong-password
```

Production startup runs the compiled seed automatically after successful
database migrations. It creates the account only when the configured email is
absent and never resets an existing account. `pnpm seed:admin` remains
available for development and performs the same idempotent operation.

In development, administrator access tokens may use
`DEVELOPMENT_ADMIN_ACCESS_TOKEN_TTL`. Production access tokens always use the
normal `ACCESS_TOKEN_TTL`.

## External data

- `TMDB_API_TOKEN` enables TMDB movie discovery.
- `MEDIAWIKI_*` configures Wikipedia ingestion.

Defaults and all available variables are documented directly in
[`.env.example`](../.env.example).
