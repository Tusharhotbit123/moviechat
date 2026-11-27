# Message–Response Cycle

How one chat message becomes a reply, **as the code stands**. Update this file with every change to the chat pipeline.

**Last updated:** 2026-11-27 · **Branch:** `refactor/simplify-chat-pipeline`

Contents: current flow (as the code runs today) → stages → SSE → outcomes → what exists for retrieval → removed → **final architecture (target)**.

> **Status: runs, but answers nothing factual.** Retrieval was deleted to be rewritten. `src/services/chat/retrieval/retrieval.service.ts` is an **empty file** and the pipeline has no retrieval stage, so the prompt carries no evidence: factual questions get "I couldn't find that in the knowledge base."; small talk still works. `src/` and `scripts/` type-check and lint cleanly. 9 test files fail, all of them already failing before this refactor.

## Flow (current)

```
Client
  │  POST /api/v1/chat/:conversationId/stream   (SSE)
  ▼
ConversationController.stream
  ▼
ConversationService.respond
  │  1. Lock the conversation turn (Redis)
  │  2. Load the last 100 messages; history = 12 most recent, oldest first
  ▼
ChatPipeline.run ───────────────────────────────────────────────┐
  │  3. Preprocess        normalize the query (output unused)    │
  │     ── retrieval: none (being rewritten) ──                  │
  │  4. Build prompt      history + question, no evidence        │
  │  5. Generate          one LLM call, plain text with [refs]   │
  │  6. Ground            3 fixed rules (placeholder)            │
  │  7. Post-process      clean, safety filter, renumber refs    │
  └──────────────────────────────────────────────────────────────┘
  ▼
ConversationService.respond
  │  8. Save the user + assistant messages with metadata
  ▼
SSE events → client:  status → sources → token → done
```

## Stages

| # | Stage | Code | What it does |
|---|---|---|---|
| 1 | Turn lock | `conversation/conversation.service.ts` `acquireTurn` | One turn per conversation at a time (Redis lock, 120 s TTL with heartbeat). |
| 2 | History | `conversation/conversation.service.ts` `respond` | The 12 most recent messages, oldest first. This is the **only** conversation memory: the model resolves "it", "that director", "the other one" from it. No entity memory is stored. |
| 3 | Preprocess | `preprocessing/` `QueryPreprocessingService` | Normalizes the **current message only** and builds search tokens. History goes to the prompt as raw text. Still runs and is traced, but nothing consumes the result until the new retrieval service exists. |
| — | Retrieval | `retrieval/retrieval.service.ts` (empty) | **Removed.** No chunks, no catalog facts, no related movies. |
| 4 | Prompt | `chat-pipeline.service.ts` `buildPrompt`, `prompt-assembly/` | System prompt, history (≤ 1,500 tokens), then `<sources>none</sources>` and the question. The assembler still supports `<facts>` (full credits per movie), `<related_movies>` and `<sources>` (≤ 3,000 tokens) for when retrieval returns. |
| 5 | Generate | `generation/llm-generation.service.ts`, `prompt-assembly/system-prompt.ts` | `sarvam:sarvam-105b` (temperature 0), falling back to `groq:openai/gpt-oss-120b`. Up to 1,500 output tokens. **One call, no retry.** Plain-text reply that ends fact sentences with `[1]`, `[F1]` markers. The system prompt tells the model to resolve references from history, to answer partially when it can, and to handle small talk without citations. |
| 6 | Ground | `generation/grounding.service.ts` | **Placeholder** until the real algorithm is chosen: (1) remove markers to unknown references; (2) drop a leading "I couldn't find that…" when a cited answer follows; (3) evidence given, but the reply cites nothing and states a number or quoted title → `NOT_FOUND`. Everything else passes, including small talk. The applied rule is saved as `groundingRule`. |
| 7 | Post-process | `postprocessing/` | Clean whitespace and duplicate paragraphs, strip unsafe markup, close an open code fence. `CitationMapper` renumbers refs to `[1]`, `[2]`…, collapses repeats and returns only the cited sources. |
| 8 | Save | `conversation.repository.ts` `commitTurn` | Stores the question and the answer with the model, the cited sources and metadata (outcome, latency, token counts, `grounded`, `groundingRule`). |

Trace stages: PREPROCESS → PROMPT → GENERATION → GROUNDING → RESPONSE.

## SSE events

| Event | Data |
|---|---|
| `status` | `{ stage: 'classifying' }` (and `'retrieving'` when a turn produces an execution result) |
| `sources` | The cited sources (title, section, URL); empty while retrieval is gone |
| `token` | The **whole answer in one event** (not streamed token by token) |
| `done` | `{ messageId, latencyMs }` |
| `error` | `{ message }` if the turn throws |

## Turn outcomes

| Outcome | When |
|---|---|
| `SUCCESS` | The answer passed grounding. |
| `INSUFFICIENT_EVIDENCE` | The answer is `NOT_FOUND`. |
| `GENERATION_FAILURE` | The prompt, the LLM call or post-processing threw; the reply says the answer service is unavailable. |

## What still exists for the new retrieval to use

| Piece | Where | Used by today |
|---|---|---|
| Chunks + embeddings (MiniLM, pgvector) + keyword index (`search_vector`) | `knowledge_chunks`, written by ingestion | Ingestion only |
| `VectorRepository.semanticSearch` / `keywordSearch` / `exactEntitySearch` | `repositories/rag/vector.repository.ts` | **Nothing** (left in place for you to reuse or delete) |
| `VectorRepository.hybridSearch` | same | The separate `/api/v1/search` endpoint |
| `CatalogRepository` (filters: runtime, year, genre, language, director, actor) | `repositories/catalog/catalog.repository.ts` | **Nothing** (only its interface) |
| `MovieFactsRepository.facts` / `related` (full credits) | `repositories/catalog/movie-facts.repository.ts` | **Nothing** since retrieval was removed |
| Retrieval types (`CompactRetrievedChunk`, `RetrievalEngineResult`, `QueryUnderstanding`) | `interfaces/retrieval`, `interfaces/query-understanding` | Prompt assembler (chunk type) |
| Old retrieval code, for reference | `docs/bugs/archive/retrieval/` | — |

## Removed in this refactor

| Removed | Was | Archived copy |
|---|---|---|
| Entity linker (`query-understanding/`) | Exact title/name match to scope retrieval; filter parsing | git history + `docs/bugs/archive/` |
| Conversation resolver | Rule-based pronoun resolution; "Which movie are you referring to?" blocks | `docs/bugs/archive/` |
| Grounding verifier | Per-block JSON checks, retry with corrections | `docs/bugs/archive/` |
| Chat retrieval service + retrieval-eval script (`pnpm eval:retrieval`) | Hybrid chunk search (pgvector + BM25 + exact-entity), top 8, relevance floor 0.32 | `docs/bugs/archive/retrieval/` |
| Debug endpoints `/analyze`, `/retrieve` | Linker and retrieval inspection | — |

## Final architecture (target)

Decided 2026-11-27. **Not built yet**: the sections above describe the code as it runs today.

```
Client ── POST /api/v1/chat/:conversationId/stream (SSE)
  ▼
1. Turn lock + history     last 12 messages, oldest first, raw text ─────────────┐
  ▼                                                                              │
2. Preprocess              current message only: normalize, search tokens        │
  ▼                                                                              │
3. Intent                  local zero-shot model                                 │
  │                        small talk ─────────────────────────┐                 │
  │ movie question                                             │                 │
  ▼                                                            │                 │
4. Retrieval (article text)                                    │                 │
  │  4a. candidates  semantic search (pgvector, MiniLM)        │                 │
  │                + entity match = DB search over chunks      │                 │
  │                  enriched with movie metadata at indexing  │                 │
  │  4b. rerank      BM25 over the candidates                  │                 │
  │                                                            │                 │
  │  Database (structured): catalog, metadata, related movies  │                 │
  │    facts + full credits for matched movies, related        │                 │
  │    movies, filters / rankings / counts as SQL              │                 │
  ▼                                                            ▼                 ▼
5. Prompt                  facts + chunks (none for small talk) + history (raw, trimmed)
  ▼
6. Generate                one Sarvam call, plain text with [refs],
  │                        resolves "it"/"that director" from history
  ▼
7. Ground                  algorithm to be decided
  ▼
8. Post-process            run the LLM's DB operation (if any) and render its rows;
                           clean, safety filter, renumber citations
  ▼
9. Save + SSE              status → sources → token → done
```

| # | Stage | Uses | Status |
|---|---|---|---|
| 1 | Turn lock + history | Redis lock; last 12 messages | ✅ built |
| 2 | Preprocess | `QueryPreprocessingService`, **current message only**; history is never preprocessed | ✅ built (output unused until retrieval exists) |
| 3 | Intent | `Xenova/nli-deberta-v3-xsmall` (`backend/models/intent`, local ONNX, zero-shot): small talk vs movie question | ⏳ to wire (model downloaded; classifier service was deleted) |
| 0 | Enrichment (indexing) | Link every chunk to its movie metadata (title, year, original title, aliases, section, people); index the enriched text for BM25; trigram index on titles for typos | ⏳ to build in ingestion (keyword index is content-only today; `original_title` empty) |
| 4a | Candidates | Semantic search over `knowledge_chunks` (pgvector, `Xenova/all-MiniLM-L6-v2`) **+** entity match as a **database search over the enriched chunks** (no query-time linker) | ⏳ to write in `retrieval/retrieval.service.ts` |
| 4b | Rerank | BM25 over the candidate chunks | ⏳ to write |
| 4c | Database | Postgres, no model: catalog facts + full credits for matched movies (`MovieFactsRepository.facts`) and related movies (`.related`) go into the prompt. Chunks are for article text only. | ⏳ to wire (repositories exist, unused by chat) |
| 5 | Prompt | `PromptAssemblyEngine`: facts (full credits), chunks, history; small talk gets history only | ✅ built (evidence inputs empty until retrieval exists) |
| 6 | Generate | `sarvam-105b`, temperature 0, one call, no retry | ✅ built (but the Groq fallback is still wired; see below) |
| 7 | Ground | Your algorithm | ⏳ placeholder (`grounding.service.ts`, 3 rules) |
| 8 | Post-process | **DB operation:** Sarvam's reply may include one whitelisted operation (`filter`, `sort`/top N, `count`, `filmography`, `related`) over whitelisted fields (year, runtime, genre, language, country, director, actor, box office). Post-processing validates it, runs it with `CatalogRepository` and renders the rows into the reply; Sarvam writes only the lead-in, the DB supplies every title and number. No SQL from the model. Then: cleaner, unsafe-markup filter, `CitationMapper`. | Cleaning ✅ built · DB operation ⏳ to build |
| 9 | Save + SSE | `commitTurn`; SSE events | ✅ built |

### Models

| Model | Job | In final architecture |
|---|---|---|
| `Xenova/nli-deberta-v3-xsmall` (local) | Intent: small talk vs movie question | ✅ keep |
| `Xenova/all-MiniLM-L6-v2` (local) | Embeddings for semantic search | ✅ keep |
| `sarvam-105b` | Answers | ✅ keep |
| `groq:openai/gpt-oss-120b` | Answer fallback (`.env` `ANSWER_FALLBACK_*`, `llm.factory.ts`) | ❌ out: **still live today** |
| `groq:llama-3.1-8b-instant` | Planner (`.env` `PLANNER_*`) | ❌ out: configured, unused |
| `Xenova/ms-marco-MiniLM-L-6-v2` | Cross-encoder reranker (`local-reranker.service.ts`) | ❌ out: BM25 reranks instead; unused |
| `models/emotion` | Emotion classifier | ❌ out: unused |

No query-rewrite model, no planner, no cross-encoder, no fallback LLM, no LLM calls inside retrieval.

### Known limits of this design

- **Follow-ups** ("Who composed the music for it?") are searched with the literal question. The model resolves "it" from history, but retrieval has already run, so entity match only fires when the movie is named in the current message.
- **Lists, filters, rankings, counts** are decided by Sarvam as a DB operation in the same call and executed in post-processing (step 8). An invalid operation → "couldn't find that". The operation schema is still to be written.
- **Grounding scope:** grounding checks only Sarvam's own text. Rows rendered from a DB operation are correct by construction and are not checked.
- **DB operations are for lists, rankings and counts only.** Questions that reason over a few movies ("which is longer?", "compare X and Y") are answered from the facts already in the prompt.

Background: `docs/bugs/2026-11-27-retrieval-root-causes.md`, `docs/bugs/2026-11-27-smoke-test-root-causes.md`.
