# LLM provider architecture

All inference uses Groq through a common gateway. Business services must never
import the concrete gateway, provider SDK, or provider endpoint.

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
                                      │
                                      ▼
                                  LLMGateway
                                      │
                                      ▼
                                 GroqGateway
```

`LLMGateway` defines initialization, plain generation, chat, JSON chat, and
streaming. `LLMFactory.getGateway()` is the only runtime entry point.

Groq credentials and model choices are configured with `GROQ_API_KEY`,
`GROQ_PLANNER_MODEL`, and `GROQ_CHAT_MODEL`.

The architecture test rejects provider SDK imports, endpoints, concrete
gateway imports, and provider-specific credentials outside the gateway,
factory, and configuration boundary.
