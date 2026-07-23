# Groq inference

MovieChat uses one shared Groq SDK client and API key with separate models for retrieval planning and user-facing response generation.

## Query planner

Queries not resolved by deterministic heuristics are planned by `llama-3.1-8b-instant`. Requests use temperature `0` and Groq JSON-object mode. Responses are parsed and validated with the strict Zod `QueryPlan` schema before reaching retrieval.

| Variable | Purpose |
| --- | --- |
| `GROQ_API_KEY` | Required shared Groq credential. It is never logged. |
| `GROQ_PLANNER_MODEL` | Lightweight planner model; defaults to `llama-3.1-8b-instant`. |
| `GROQ_PLANNER_TIMEOUT_MS` | Planner request timeout; defaults to 10 seconds. |
| `GROQ_CHAT_MODEL` | Model reserved for final grounded response generation. |

Transient provider failures and malformed JSON are retried once. Persistent failures produce a minimal heuristic retrieval plan. A clarification plan is used only for empty queries or genuinely unresolved conversational references.

Planner logs include latency and Groq-reported token usage. Planner output is never shown directly to users or treated as factual evidence.
