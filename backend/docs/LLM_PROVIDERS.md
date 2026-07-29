# LLM providers

MovieChat selects planner and answer providers independently through
environment variables. All consumers use `LLMFactory`; provider credentials,
endpoints, request formatting, structured output, streaming, and provider
errors remain inside gateway implementations.

## Provider selection

```env
PLANNER_PROVIDER=ollama
PLANNER_MODEL=qwen2.5:3b
ANSWER_PROVIDER=groq
ANSWER_MODEL=llama-3.3-70b-versatile
```

Supported provider values are `ollama`, `groq`, `gemini`, and `openrouter`.
Changing providers or models does not require code changes.

## Shared configuration

| Variable | Purpose |
| --- | --- |
| `PLANNER_PROVIDER` | Provider used for structured query planning. |
| `PLANNER_MODEL` | Planner model name supplied to that provider. |
| `ANSWER_PROVIDER` | Provider used for answers and answer streaming. |
| `ANSWER_MODEL` | Answer model name supplied to that provider. |
| `LLM_PLANNER_TIMEOUT_MS` | Existing provider-neutral planner timeout. Also the Ollama planner fallback when its override is omitted. |

API keys are validated only when their provider is selected:

- `GROQ_API_KEY`
- `GEMINI_API_KEY`
- `OPENROUTER_API_KEY`

## Ollama

| Variable | Default | Purpose |
| --- | ---: | --- |
| `OLLAMA_BASE_URL` | `http://localhost:11434` | Native Ollama API base URL. |
| `OLLAMA_PLANNER_TIMEOUT_MS` | `LLM_PLANNER_TIMEOUT_MS` | Ollama planner completion deadline. |
| `OLLAMA_ANSWER_TIMEOUT_MS` | `120000` | Ollama answer and streaming connection deadline. |
| `OLLAMA_HEALTH_TIMEOUT_MS` | `5000` | `/api/tags` deadline. |
| `OLLAMA_READINESS_TIMEOUT_MS` | `120000` | Startup inference readiness deadline, including a cold model load. |
| `OLLAMA_KEEP_ALIVE` | `5m` | Value sent as Ollama `keep_alive`. |
| `OLLAMA_CONTEXT_LENGTH` | model default | Optional Ollama `num_ctx` value. |

At startup, MovieChat checks `/api/tags`, verifies that the configured model is
installed, and performs a two-token inference. The startup error identifies an
unavailable server or missing model and provides the corresponding `ollama`
command.

Ollama planner and answer calls use native `/api/chat` structured-output
schemas. Successful inference logs include model loading, prompt evaluation,
and completion timing reported by Ollama.

## Groq compatibility

Groq continues to use its OpenAI-compatible `/chat/completions` request,
`response_format: {"type":"json_object"}` for structured output, SSE parsing
for streams, and the existing shared HTTP retry behavior. Ollama-specific
timeouts and runtime options are never added to Groq requests.

## Request telemetry

LLM request logs include provider, model, planner/answer operation, configured
timeout, estimated prompt tokens, completion-token limit, latency, and retry
count. Prompts, API keys, and complete request bodies are not logged.
