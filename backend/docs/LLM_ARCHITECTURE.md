# LLM provider architecture

Business services never import provider SDKs, endpoints, credentials, or
concrete gateways.

```text
API
 │
 ▼
ConversationManager / Chat Service
 │
 ▼
TurnOrchestrator
 ├──────────────► QueryPlanner ───────┐
 ├──────────────► Answer generation ──┤
 └──────────────► Streaming ──────────┤
                                      ▼
                                  LLMFactory
                              ┌───────┼────────┐
                              ▼       ▼        ▼
                           Ollama   Groq    Gemini/OpenRouter
                           Gateway Gateway      Gateways
```

`LLMGateway` is the single inference contract. `LLMFactory` exposes independent
planner and answer gateways, cached by provider and model:

- `getPlannerGateway()`
- `getAnswerGateway()`
- `getGateway()` remains an answer-gateway compatibility alias.

Provider selection and models come from `PLANNER_PROVIDER`, `PLANNER_MODEL`,
`ANSWER_PROVIDER`, and `ANSWER_MODEL`. Mixed-provider configurations are
supported without code changes.

The architecture test rejects provider-specific credentials, endpoints,
gateway imports, and provider SDK imports outside gateways, configuration, and
the factory.
