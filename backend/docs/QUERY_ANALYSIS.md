# Query Analysis Engine

The Query Analysis Engine consumes a `CanonicalQuery` and returns only:

```ts
{
  intent,
  task,
  emotion,
  sentiment,
  entities,
  constraints,
  retrievalStrategy,
  intentConfidence,
  emotionConfidence,
  deterministicConfidence,
  overallConfidence,
  confidence
}
```

Intent and emotion are independent local Transformers.js inference stages. They
run sequentially and obtain their pipelines exclusively through the singleton
`ModelManager`. The manager validates paths, loads lazily, caches each model,
supports explicit warmup and health checks, and disposes loaded pipelines during
graceful shutdown.

Remote model loading is disabled and every pipeline load uses
`local_files_only=true`. No Hugging Face download fallback exists. Configure:

```dotenv
MODEL_ROOT=./models
INTENT_MODEL_PATH=intent
EMOTION_MODEL_PATH=emotion
QUERY_ANALYSIS_NEURAL_ENABLED=true
INTENT_HIGH_CONFIDENCE=0.70
INTENT_MEDIUM_CONFIDENCE=0.45
INTENT_LOW_CONFIDENCE=0.25
```

Both model paths are relative to `MODEL_ROOT`. A supported ONNX Transformers.js
model can replace either directory without a code change, provided it supports
the corresponding zero-shot intent or text-classification emotion task.
At startup, the application validates that both paths exist before opening database,
Redis, or LLM provider connections. Loading remains lazy until classification or
an explicit `ModelManager.warmup()` call.

Intent inference uses the human-readable candidates in the canonical
`INTENT_HYPOTHESES` registry. The model output is mapped back to the corresponding
`Intent` without string casting. Medium- and high-confidence predictions are
accepted only when they satisfy structural requirements. Lower-confidence
predictions use deterministic lexical evidence inside the analysis layer; for
example, greetings cannot silently become movie recommendations, and
`SIMILAR_MOVIES` requires a similarity seed.

Neural analysis is enabled by default. Both local model directories must be
provisioned before startup. Missing models fail startup with a local-path error;
there is no remote-download or legacy planner fallback.

`QueryAnalysisEngine` is the sole owner of intent, task, emotion, entities,
constraints, retrieval strategy, and confidence. Intent, emotion, and
deterministic confidence remain separate. `overallConfidence` is selected from
the decision source rather than averaging unrelated classifier scores;
`confidence` remains its backward-compatible alias. Sentiment, entity formatting,
constraints, task mapping, conversation-reference detection, retrieval-strategy
selection, and confidence aggregation occur inside that engine. Downstream task
planning selects operations from the immutable result without inspecting query
text. Retrieval, context assembly, prompt assembly, generation, and response
post-processing all receive the same analysis object.

The production flow is:

```text
preprocessing
→ query analysis
→ task planning
→ retrieval
→ context assembly
→ prompt assembly
→ LLM generation
→ response post-processing
```

In development with `DEBUG_API_ENABLED=true`, `POST /api/debug/analyze` accepts
`{ "query": "..." }` and returns only intent, emotion, sentiment, elapsed time,
local model paths, and compact confidence fields. With `DEBUG_PIPELINE=true`,
candidate rankings are written to the existing structured logger. Hypotheses,
raw model tensors, and prompts are never logged or exposed.
