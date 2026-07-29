# LLM Generation Engine

The LLM Generation Engine accepts only `PromptAssemblyResult`. It converts the
assembled system and user prompts into provider messages and delegates inference
to the existing `LLMGateway` abstraction.

It supports non-streaming and streaming generation. Provider-level HTTP retry
and timeout behavior remains in the gateways. The engine adds an overall
deadline, caller cancellation, and ordered failover across injected gateways.
A streaming request fails over only before emitting content, preventing mixed
responses from different models.

Token counts use the same deterministic character estimator when a gateway does
not expose usage. The compact result contains the response, model, provider,
input and output token estimates, elapsed generation time, and finish reason.

The engine performs no retrieval, prompt construction, analysis, or domain
logic. Existing chat generation services remain available to the current
production orchestrator.

In development with debug APIs enabled, `POST /api/debug/generate` accepts an
assembled prompt DTO and returns generation metadata without exposing the model
response.
