# Message–Response Cycle

How one chat message becomes a reply, **as the code stands**. Update this file with every change to the chat pipeline.

**Last updated:** 2026-11-30 (commit `66fb3183`) · **Branch:** `refactor/simplify-chat-pipeline`

Contents: **services in order** → current flow → stages → SSE → outcomes → what exists for retrieval → removed → final architecture (target).

> **Update (2026-11-30, branch `refactor/next-and-firebase`):** `backend/` is now the **chat microservice**. Its only route is the stateless `POST /api/chat` `{ query, history }` → `TurnOutcome` as plain JSON (`status`, `answer`, `sources`, `metadata`, `generation`; no envelope, Next.js shapes the response; errors still come as `{ success: false, error }`). Conversations, users, auth, history storage and the old SSE stream (`/chat/:conversationId/stream`) moved out to Next.js + Firebase. The caller sends the last messages as `history` (the pipeline trims to 12 / its token budget). Redis and BullMQ are gone. Ingestion lives in one folder, `services/ingestion` (job record, CSV manifest, Wikipedia resolve → extract → map → chunk → save), kept without routes and running in-process on the same database; the embedder (`services/ingestion/localEmbedding.service.ts`) lives there too and chat imports it for question embeddings. The knowledge-base export/import feature was removed. New ingestion routing comes later.

  **Layout:** `backend/src` now has only `server.ts` (wires the app: CORS, JSON body, `requestLogger`, startup checks, mounts `routes/` (`health/`, `chat/`, `ingest/`, one router each), then `notFound` and `errorHandler`; no helmet, compression, rate limit or graceful shutdown), ingestion is `POST /api/ingest` (`controllers/ingest`; a CSV body that `WikipediaIngestionService.start` parses, answers 202 and ingests in the background; the old job queue, worker and job bookkeeping are gone, though the `ingestion_jobs` tables remain in the schema), `config/` (env, database, `logger/` (one file: the pino logger and `requestLogger`), `errors/` with the 404 and error handlers), `controllers/` (`chat/` validates the body itself, `ingest/`, `health/`), `repositories/` (`movieMetadata/`, `movieChunks/`), `services/` (`chat/`, `ingestion/`; no pipeline trace: a failed turn logs `Chat turn failed` with its stack, and per-turn details are in the response `metadata`; `DEBUG_PIPELINE` and `LOG_REQUEST_CYCLE_ONLY` are gone); the smoke runner lives in `backend/smoke/`. Types live next to their users (e.g. `TurnOutcome` and `ChatInput` in `services/chat/chat.service.ts`, `MovieChunk` in `repositories/movieChunks/movieChunk.repository.ts`). **LLM calls:** one class, `config/llm/llm.client.ts` (`LlmClient`), for every provider (all OpenAI-compatible). It sends the chat request and throws on an HTTP error or an empty reply, so generation falls back to the next endpoint (answer model, then `ANSWER_FALLBACK_*`). Providers: cloudflare, sarvam, groq. Timeout 120 s, no retries, no cancellation, temperature always 0. `LlmClient.answer` and `LlmClient.fallback` are built once at startup, so a missing provider key (answer or fallback) stops the server before it listens; `env.ts` no longer repeats that check. The reply carries the API's own `finish_reason`, which becomes `generation.finishReason` (no longer guessed from token estimates). **Switching providers is safe:** `LlmClient.profile(provider, model)` holds everything provider-specific (URL, auth, extra fields such as `reasoning_effort`, low for gpt-oss models), and `LlmClient.standardize` drops inline `<think>` blocks, so a reply that is only reasoning counts as empty and the fallback runs. gpt-oss's `【n】` citations are mapped to `[n]` with the other citation formats in `CitationNormalizer` (postprocessing), before grounding. An empty reply because reasoning used the whole budget reports `finish_reason: length` clearly so the fallback runs. **Database:** Drizzle end to end (Prisma removed). `db` (`config/database.ts`, a `node-postgres` pool) serves chat and ingestion; the schema is hand-maintained in `backend/drizzle/schema.ts` (13 tables, `vector(384)` embeddings, `tsvector` filled by a trigger) with migrations in `backend/drizzle/migrations/` (`pnpm db:generate`, `pnpm db:migrate`; Docker runs them with `RUN_MIGRATIONS=true`). The 0000 baseline is idempotent and the old app's unused tables were dropped in 0001. File paths elsewhere in this doc predate this move.

> **Update (2026-12-02, rerun follow-up):** Studio and subject filters match word by word in the singular, so "dreams" finds "dream world" and "Marvel" finds "Marvel Studios" and "Marvel Enterprises". The prompt asks for a studio's short name and a one- or two-word subject, with a "not Marvel" example.

> **Update (2026-12-02, bug report 11 G2 genres):** Mapping version 3. Genres from a film's first sentence now also carry the broad genre they imply (heist or gangster is Crime, dystopian or space opera is Science fiction, romantic is Romance), and hyphen spellings are merged ("Science-fiction" is "Science fiction"). Wikidata adds War, Drama, Family, Biographical, Historical, Western and Documentary, but not War to science fiction films. Its noisier genres (horror, romance, musical, crime) are skipped. Effect on the catalog: War films 15 → 38 (Schindler's List, The Pianist, Dunkirk), Drama 107 → 268, Family 0 → 91, Romance 6 → 39. A title given in two scripts keeps the line that matches the page title ("Солярис Solaris" is now "Solaris"). All 638 films were re-ingested.

> **Update (2026-12-02, bug report 11 G1, G3, G4 code):** (G1) A `<db>` lookup that fails the zod whitelist now goes back to the model once (`DB_RETRIES` = 1) with the reason: each issue as field, message and the value sent (`ParsedReply.error`), as tool-use APIs return a failed tool call. Still invalid → dropped; if the model's text is only a lead-in (empty or ending in ":") the answer is "I couldn't run that lookup on the catalog…" (`INSUFFICIENT_EVIDENCE`), never a bare lead-in. `metadata.dbErrors` lists the reasons. Schema: `director`/`actor`/`composer`/`writer` take one name or a list that must all be credited; `where.title` names the movies to rank or filter (each resolved with the title match; with it, the matched-movies restriction is not applied); `sort` may be a bare field name. (G3) New `where.company` and `where.subject` (part match, no case or accents, over `movies.companies` / `movies.subjects` from Wikidata) and `where.not` to leave out genres, studios, subjects or people. Prompt: fields and six examples (two actors, named titles, Pixar, time travel, two exclusions). (G4) `related` resolves its seed as a title lookup, so short titles (Up, Heat) work; person filters match `people.name_key` against the unaccented, lower-cased name ("Andy Garcia" = "Andy García"). Live: Bale + Caine → 4 Nolan films; Godfather + Andy Garcia → Part III; Pixar → 16; time travel → Back to the Future, Terminator 2…; related Up → Inside Out, Soul, Monsters, Inc. Unit tests 85.

> **Update (2026-12-03, bug report 08 W4–W5):** (W4) The always-on `<related_movies>` block is gone (it cost ~800 tokens a turn and was needed in ~2% of cases; "Who directed Inception?" evidence went from ~2,430 to ~1,650 tokens). "Movies like X" uses `<db>{"op":"related"}` (prompt rule + example). Related movies are ranked by shared director ×3, each shared actor ×2 (up to 3), genre Jaccard overlap, then nearest release year (was: weighted counts with an alphabetical tie-break); people are matched by name with list bullets stripped. (W5) Ingestion clean-up: comments and `<ref>`s are removed before infobox fields are split (a stray `]]` in a comment had merged Arrival's fields into junk), all list templates are unwrapped (`{{Plain list}}` with a space had dropped The Matrix Reloaded's cast) and list bullets stripped (3,387 names started with `* `); hatnote/navbox divs are dropped from article text; lines without letters and chunks under 25 letters are dropped. Embedding fingerprint bumped to `+ctx3`; all stored movies re-ingested by page id (`WikipediaResolver.byPageId`), orphaned people removed.

> **Update (2026-12-03, bug report 08 W1–W3):** (W1) Ingestion now stores each film's Wikipedia redirects as aliases (only ones sharing a word with the title; disambiguation suffixes stripped) and its Wikidata "part of the series" (P179, list articles skipped) as `movies.collection`; unchanged pages refresh both via `WikipediaPersistenceService.saveExtras`. Backfilled all 638 documents: 2,079 aliases, 233 films with a series. `<db>` gained a `collection` filter (prompt field + LOTR example). (W2) Embedding check: MiniLM vs `bge-small-en-v1.5` over all 34,905 chunks gave the same movie recall (30/31 top 10) and the same movie/off-topic separation (93%), bge only slightly better on sections, so MiniLM stays. Without a focus movie, retrieval is now relevant only when the top similarity ≥ `RELEVANCE_FLOOR` 0.42 (was 0.32; just under the lowest movie question, 0.433) **and** a question keyword appears in the top 10 meaning matches, and never for a pronoun ("it", "he"…) with no earlier messages; the prompt tells the model to ask which movie is meant. On 102 movie and 25 off-topic questions: 102/102 kept, 20/25 blocked. (W3) Follow-up carry-over walks back through earlier user messages (newest first) to the last one naming a movie (`previousQuestions`). Retrieval eval 35/35; unit tests 83.

> **Update (2026-12-02, postprocessing):** `5Postprocessing/` is one service, `postprocessing.service.ts` (`PostprocessingService`), replacing `dbOperation.ts`, `responseComponents.ts`, `responsePostprocessing.service.ts` and `responsePostprocessing.interface.ts`. Three steps, in the order chat uses them: `parse(reply)` takes out the `<db>` lookup (zod whitelist, unchanged) and normalises citation styles and stray tags; `listRows(operation, result)` renders lookup rows; `finish(answer, references)` cleans the text, strips unsafe markup, closes an open code fence and renumbers citations, returning `{ message, cited }`. Removed: the unused diagnostics/`debug` path, the copied metadata, `ResponseSafetyFilter`. Link allow-list (OWASP LLM05): markdown link targets other than http(s)/mailto become `about:blank` (was `javascript:` only), and a target with parentheses (`javascript:alert(1)`) no longer leaves a stray `)`. Old and new output compared identical on sample replies otherwise. Unit tests: `postprocessing.service.test.ts` (14). Live: "Movies under 90 minutes" ran a `<db>` filter (10 rows); "Top 3 highest-grossing movies" and "Which films did Hans Zimmer score?" were answered from retrieved chunks instead of a lookup (model not following the Operations section; open issue).

> **Status (2026-12-02, batch 1 with Claude as the model):** 482/512 (94.1%) on the first 512 batch-1 cases, real pipeline with Claude agents answering every model call; about 11 real failures, the rest scorer or test issues. Biggest real bug: the `related` lookup misses short titles (Up, Her, Coco) because it calls the title match without the title-lookup flag. Details: `docs/bugs/10-batch-01-agent-run-94pct.md` (B1–B7).

> **Update (2026-12-02, Sarvam back):** answer model is Sarvam `sarvam-105b` again (`ANSWER_URL=https://api.sarvam.ai/v1`, Bearer auth works, no code change; reasoning arrives in `reasoning_content`, not `content`), Groq fallback unchanged, Cloudflare commented out in `.env`. The smoke runner (`smoke/smokeRunner.ts`) no longer stops at the first failure: it runs all scenarios, prints the start of each failing answer and a `N/20 passed` score. Smoke (20 scenarios): Sarvam 17/20, Claude standing in for the model 18/20; failures in `docs/bugs/09-sarvam-vs-agent-smoke-85pct.md` (S1–S5).

> **Update (2026-12-02, generation):** the generation stage is provider-neutral. `4Generation/generation.service.ts` (`GenerationService`) replaces `llmGeneration.service.ts`, `generationEngine.interface.ts` and `config/llm/llm.client.ts`: an endpoint is any OpenAI-compatible base URL + Bearer key + model, from `ANSWER_URL` / `ANSWER_API_KEY` / `ANSWER_MODEL` and optional `FALLBACK_URL` / `FALLBACK_API_KEY` / `FALLBACK_MODEL` (all three or none) and `REASONING_EFFORT`; the old `ANSWER_PROVIDER`, `CLOUDFLARE_*`, `SARVAM_*`, `GROQ_*` keys are gone. Each endpoint gets one retry on 429 / 5xx / network error (after `Retry-After`, capped at 5 s, or ~1 s with jitter); other 4xx, a 120 s timeout or an empty reply go straight to the fallback. `Generation` = `{ text, model, durationMs, finishReason, usage? }` with the API's real token usage (logged per reply); `provider` dropped. Grounding is now a private `ChatService.ground()` returning `{ answer, grounded }` (`grounding.service.ts` deleted, `metadata.groundingRule` removed; tests in `chat.service.test.ts`). The `<retrieve>` parser is now a private `ChatService.retrieveRequest()` too (`retrieveRequest.ts` deleted). Stage files: `generation.service.ts`, `index.ts`. Unit tests: `4Generation/generation.service.test.ts` (7, `fetch` mocked); grounding and `<retrieve>` parsing in `chat.service.test.ts`. Live check: Cloudflare answered "Who directed Inception?" in 1.3 s (4,162 in / 28 out tokens); Groq fallback answered too.

> **Update (2026-12-02, prompt assembly):** `promptAssembly.service.ts` cleaned up (types `Message`, `Reference`, `Prompt`, `PromptInput`; helpers are private static methods; references built explicitly as facts `F1…` then budgeted chunks `1…`; the unused `estimatedTokens` / `inputTokens` / `outputTokens` removed). A history message over 1,200 characters is now cut at the last sentence end (or else the last space) past the halfway point, so names and figures aren't split. Unit tests: `3PromptAssembly/promptAssembly.service.test.ts` (23).

> **Update (2026-12-01, agentic loop + prompt):** the model stays the decision layer and the system serves it: `ChatService.run` now loops on `<retrieve>` (up to 3 rounds, stops on a repeated or unresolvable request) instead of one retry; `metadata.retrieveRequest`/`retrieveRequestResolved` became `metadata.retrieveRequests` (array with `resolved`). `systemPrompt.ts` is regrouped into provider-neutral Markdown sections (Role, Information, Answering, Citations, Conversation, Operations with `<retrieve>`/`<db>`, Examples), with no cross-references by rule number; wording and tag formats unchanged. Two lines added (2026-12-02): a stop rule for operations (ask again only for something different; if a result still lacks the answer, answer with what you have or give the not-found sentence) and an out-of-scope rule (non-movie questions get a short "I only help with movies", not the not-found sentence, so they come back as `SUCCESS`, not `INSUFFICIENT_EVIDENCE`). No smoke run yet.

> **Update (2026-12-01, retrieval):** three standard production practices added to `2Retrieval/retrieval.service.ts`. (1) **Keyword leg:** a Postgres full-text search (`MovieChunkRepository.searchByKeywords`, the existing `search_vector` tsvector + GIN index, OR of the keyword words, ordered by `ts_rank_cd`, score = cosine similarity) runs globally (top 24) and per focus movie (top 16) next to the vector search, so chunks that match a rare word but aren't in the vector top-k now reach the rerank. The tsvector has no `unaccent`, so this leg alone misses accent variants. (2) **Follow-ups:** when the question names no movie and has a reference word ("it", "that", "the other"…), the movies of the previous user message become the focus movies; the model's `<retrieve movie="…"/>` still overrides. (3) **Per-chunk floor:** unpinned chunks with similarity < `CHUNK_FLOOR` (0.25) and no keyword hit are dropped before ranking; `metadata.droppedByFloor` reports how many. No smoke run yet. **Retrieval eval:** `pnpm eval:retrieval` (`backend/evaluation/retrieval/`, 34 cases in `cases.json`, calls `RetrievalService.retrieve` directly, no model) reports movie found, expected section in the returned chunks, and off-topic ignored; first run 29/34 (misses: a follow-up asking how a movie "ends", two plot-description questions, "lonely robot" matching the title *Robots*, and a weather question judged relevant). Unit tests: `2Retrieval/retrieval.service.test.ts` (16 tests; repositories and the embedder are mocked). **Eval fixes (same day):** (a) `searchByEmbedding` sets `hnsw.ef_search = 200` (pgvector default 40 missed exact nearest neighbours; recall of the exact top 24 over the eval questions 83.9% → 96.9%, 8 → 17 ms per query; 400 gave 98.2% at 22 ms). (b) A carried-over follow-up embeds `"<carried titles> <search text>"`; title lookups now run before the embedding. (c) The title lookup's typo fallback is rejected when the typed word occurs in the indexed text (`search_vector @@ plainto_tsquery`), so "lonely robot" no longer matches *Robots* while "Interstelar" still matches *Interstellar*. Eval now **34/35** (new `typo-title` case; the remaining miss is the weather question, left as is). Unit tests: 18 in the retrieval file.

> **Update (2026-11-30, bug report 07):** answer model switched to **Cloudflare Workers AI `@cf/openai/gpt-oss-120b`** (`ANSWER_PROVIDER=cloudflare`; Sarvam out of credits; Sarvam still supported). F1 fixes: stub chunks (`[ edit | edit source ]` only, 104) and table-of-contents chunks (31) deleted and no longer produced by the chunker; rerank fuses BM25 with semantic rank and ignores the matched movies' title words; each matched movie's infobox + first lead chunk are pinned ahead of the ranked chunks; the model can ask for a whole section with `<retrieve movie="…" section="Plot"/>`; prompt rule 4 answers from partial evidence (summaries, comparisons); rule 5 keeps earlier instructions ("no spoilers") on later turns. Scores below are from Sarvam and are not comparable with gpt-oss runs.

> **Status (2026-11-30): smoke 88/92 (95.7%)**, run `2026-11-29T19-14-03-434Z`, with Sarvam reasoning `low` and `ANSWER_MAX_TOKENS=8000` (82/92 with reasoning off; Step 3 76/94; old pipeline 67/94; empty-retrieval baseline 14/99). 0 empty replies, 0 leaked tags. Latency per turn: p50 6.1 s, p95 28 s, max 42 s (reasoning off: p50 0.5 s, p95 1.8 s). 197/197 unit tests, typecheck and lint clean. Remaining failures: `docs/bugs/05-model-instruction-following-89pct.md`. Since then (uncommitted → this commit): conversation service moved to `services/user/` and cleaned up (report 06 C1–C5, C8); chat pipeline cleaned up (P1–P8): one linear `run()`, `TurnOutcome` = `{ status, answer, sources, metadata }`, failure stage `PIPELINE`. Smoke at `bc106944` was 82/92 (6 turns lost to the shared 30 s HTTP timeout on slow Sarvam reasoning turns); with the Sarvam gateway's own 120 s timeout: **88/92 (95.7%)**, run `2026-11-30T09-55-01-110Z`, all turns answered by Sarvam, latency p50 11.9 s / p95 47.5 s.
>
> Previous status: runs, but answers nothing factual. Retrieval was deleted to be rewritten. `src/services/chat/2Retrieval/retrieval.service.ts` is an **empty file** and the pipeline has no retrieval stage, so the prompt carries no evidence: factual questions get "I couldn't find that in the knowledge base."; small talk still works. `src/` and `scripts/` type-check and lint cleanly. 9 test files fail, all of them already failing before this refactor.

## Services in order

How a question becomes an answer, step by step:

```
You ask a question
   ↓
1. Clean up the question            (QueryPreprocessingService)
   ↓
2. Spot movie names in it           (MovieMatchRepository)
   ↓
3. Find matching Wikipedia text     (RetrievalService)
   ↓
4. Add movie facts from the DB      (MovieFactsRepository)
   ↓
5. Build the prompt                 (PromptAssemblyEngine)
   ↓
6. Sarvam writes the answer         (LLMGenerationEngine)
   │   ↳ needs another movie? → back to step 3 for that movie, then ask again
   ↓
7. Check the answer has sources     (GroundingService)
   ↓
8. Run any list lookup in the DB    (CatalogQueryRepository)
   ↓
9. Tidy up and number the sources   (Post-processing)
   ↓
Answer saved and sent to you        (ConversationService, services/user/)
```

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
ChatService.run ───────────────────────────────────────────────┐
  │  3. Preprocess        normalize the current message          │
  │  4. Retrieve          entity match + semantic → BM25 rerank  │
  │  5. Build prompt      DB facts + related + chunks + history  │
  │  6. Generate          one Sarvam call, plain text with [refs]│
  │  7. Normalize + ground  split off <db> lookup; fix citation  │
  │                       labels; 3 fixed rules on model text    │
  │  8. DB lookup         run the whitelisted op, render rows    │
  │  9. Post-process      clean, safety filter, renumber refs    │
  └──────────────────────────────────────────────────────────────┘
  ▼
ConversationService.respond
  │ 10. Save the user + assistant messages with metadata
  ▼
SSE events → client:  status → sources → token → done
```

## Stages

| # | Stage | Code | What it does |
|---|---|---|---|
| 1 | Turn lock | `services/user/conversation-turn-lock.ts` `ConversationTurnLock.acquire` | One turn per conversation at a time (Redis lock, 120 s TTL with heartbeat). |
| 2 | History | `services/user/conversation.service.ts` `respond` | The 12 most recent messages, oldest first. This is the **only** conversation memory: the model resolves "it", "that director", "the other one" from it. No entity memory is stored. |
| 3 | Preprocess | `1Preprocessing/` `QueryNormalizer.normalize` | Normalizes the **current message only** (Unicode, whitespace, quotes and dashes, lowercase, contractions, repeated letters and punctuation; slang is left as typed because expanding it added noise words) into the text retrieval searches with. Retrieval's keyword terms (`RetrievalService.keywords`; tuning values in `2Retrieval/constants.ts`) fold accents on both query and chunks, so "amelie" matches "Amélie". Unit tests: `queryNormalizer.service.test.ts` (`pnpm test`, Node's built-in runner). The model still gets the original message; history goes to the prompt as raw text. Empty or over-10,000-character messages are rejected with 400 by the chat controller. |
| — | Retrieval | `2Retrieval/retrieval.service.ts`, `repositories/catalog/movie-match.repository.ts` | Entity match (or the previous question's movies for a follow-up) + semantic and full-text candidates → chunk floor → BM25 rerank → top 8 (details in **Final architecture** 4a–4c). |
| 4 | Prompt | `chat.service.ts` `buildPrompt`, `3PromptAssembly/` | System prompt, history (≤ 1,500 tokens), then `<sources>none</sources>` and the question. The assembler still supports `<facts>` (full credits per movie), `<related_movies>` and `<sources>` (≤ 3,000 tokens) for when retrieval returns. |
| 5 | Generate | `4Generation/llmGeneration.service.ts`, `3PromptAssembly/systemPrompt.ts` | `sarvam:sarvam-105b` (temperature 0), falling back to `groq:openai/gpt-oss-120b`. Up to 1,500 output tokens. **One call, no retry.** Plain-text reply that ends fact sentences with `[1]`, `[F1]` markers. The system prompt tells the model to resolve references from history, to answer partially when it can, and to handle small talk without citations. |
| 6 | Ground | `4Generation/grounding.service.ts` | **Placeholder** until the real algorithm is chosen, one rule: evidence given, but the reply states a number or quoted title and cites none of the supplied labels → `NOT_FOUND`. Everything else passes, including small talk. Unknown markers are dropped by `CitationMapper`. The rule, when applied, is saved as `groundingRule`. |
| 7 | Post-process | `5Postprocessing/` | Clean whitespace and duplicate paragraphs, strip unsafe markup, close an open code fence. `CitationMapper` renumbers refs to `[1]`, `[2]`…, collapses repeats and returns only the cited sources. |
| 8 | Save | `conversation.repository.ts` `commitTurn` | Stores the question and the answer with the model, the cited sources and metadata (outcome, latency, token counts, `grounded`, `groundingRule`). |

Trace stages: PREPROCESS → RETRIEVAL → PROMPT → GENERATION → (RETRIEVAL_REQUESTED → PROMPT → GENERATION, only when the model asks for a movie) → GROUNDING → DB_OPERATION (only when the model declares a lookup) → RESPONSE; a failure anywhere is traced as PIPELINE.

## SSE events

| Event | Data |
|---|---|
| `status` | `{ stage: 'thinking' }`, sent once before the turn runs |
| `sources` | The cited sources (title, section, URL); empty while retrieval is gone |
| `token` | The **whole answer in one event** (not streamed token by token) |
| `done` | `{ messageId, latencyMs }` |
| `error` | `{ message }` if the turn throws |

## Turn outcomes

| Outcome | When |
|---|---|
| `SUCCESS` | The answer passed grounding. |
| `INSUFFICIENT_EVIDENCE` | The answer is `NOT_FOUND`. |
| `GENERATION_FAILURE` | Any stage threw (trace stage `PIPELINE`); the reply is "The answer service is temporarily unavailable. Please try again." |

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

**Principle: the LLM decides, everything else assists and verifies.** Sarvam is the only decision layer: what was asked, what "it" refers to, whether a catalog lookup is needed and which one, and how to answer. Retrieval, the database, grounding and post-processing are deterministic helpers that never trust the model blindly: lookups go through a whitelist, list rows come only from the database, and grounding checks the model's own text. The model chooses; it can't make up the data.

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
  │  4b. rerank      BM25 + semantic rank fusion               │                 │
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
| 0 | Enrichment (indexing) | Every chunk linked to its movie (`movieId`, title, year, section, header: 34,916/34,916); header indexed in `search_vector` with weight A (migration `0017`); trigram indexes on titles, aliases, people (`0015`) | ✅ built (Step 1). Missing: original titles (`original_title` empty), aliases (`movie_aliases` empty) |
| 4a | Candidates | **Entity match** (`repositories/catalog/movie-match.repository.ts`): catalog titles + aliases matched on word boundaries (leading article optional, roman numerals = digits); if nothing matches, one ≥ 5-letter word may be ≤ 2 edits off; short/numeric titles ("It", "Up", "1917") need a capital mid-sentence or a "movie/film" cue; a year in the question picks the remake; max 3. **Follow-up carry-over**: no movie named + a reference word → the previous user message's movies. **Candidates**: global semantic top 24 + per matched movie semantic top 32 + its first 4 chunks (infobox, lead) + full-text (tsvector) top 24 globally and top 16 per matched movie | ✅ built (Step 2) |
| 4b | Rerank | **Chunk floor**: unpinned chunks with similarity < 0.25 and no keyword hit are dropped. In-memory **BM25** over the candidates on `contextHeader + content` (stop words, reference words like "it"/"other" and plurals normalized); the matched movies' own title words are left out of the BM25 query (every chunk of the movie has them); BM25 rank fused with semantic rank (reciprocal rank fusion, k 60; no keyword hit = no BM25 credit); matched movies' chunks ranked ahead (boost, not filter); top 8, each matched movie capped at ⌈8/n⌉ | ✅ built (Step 2) |
| 4b+ | Pinned | Ahead of the ranked chunks: each matched movie's infobox + first lead chunk (1 each when 3 movies matched), and the whole section the model asked for with `<retrieve … section="Plot"/>` (up to 12 chunks) | ✅ built (report 07) |
| 4c | Database | Postgres, no model: catalog facts + full credits for matched movies first, then the chunks' movies (max 3, `MovieFactsRepository.facts`) and related movies for the first (`.related`) go into the prompt. | ✅ built (Step 2) |
| 5 | Prompt | `PromptAssemblyEngine`: facts (full credits), chunks, history; small talk gets history only | ✅ built (evidence inputs empty until retrieval exists) |
| 6 | Generate | `sarvam-105b`, temperature 0, reasoning `low` (`SARVAM_REASONING_EFFORT`), reply budget `ANSWER_MAX_TOKENS=8000` (reasoning tokens count against it; at 1,500 Sarvam could spend the whole budget thinking and return nothing). One call, then up to 3 more while the model asks for a movie or a section with `<retrieve>` (a repeated or unresolvable request ends the loop; `metadata.retrieveRequests` lists them) | ✅ built (but the Groq fallback is still wired; see below) |
| 7 | Ground | Your algorithm. Before it, `CitationNormalizer` maps the model's citation variants (`[S1]`, `[Source 2]`, `[1, 2]`) onto prompt labels and strips echoed prompt tags; without it most correct answers were discarded as uncited | ⏳ placeholder (`grounding.service.ts`, 3 rules) · normalizer ✅ |
| 8 | Post-process | **DB lookup** (`5Postprocessing/dbOperation.ts`, `repositories/catalog/catalog-query.repository.ts`): Sarvam may append `<db>{…}</db>` (prompt rule 10). Whitelist (zod): `op` filter / top / count / filmography / related; `where` year, runtime (number or lt/lte/gt/gte), genre, language, country, director, actor, composer, writer; `sort` year / runtime / box_office / title; `limit` ≤ 20; `exclude` titles; `movie` (related). Valid → run on Postgres (reusing `whereFor`) and render "- Title (Year)[, runtime / box office]" after the model's lead-in (or "Here is what I found in the catalog:" if the lead-in fails grounding). With ≥ 2 matched movies, top/filter/count rank only those (comparisons). Invalid → sent back to the model once with the reason; still invalid → dropped, and a bare lead-in becomes a can't-run sentence (2026-12-02 update). Rows are listed as catalog sources. Then: cleaner, unsafe-markup filter, `CitationMapper`. | ✅ built (Step 3) |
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

- **Data fix (Step 3):** budget/box office parsing now uses the first `$` figure and keeps range units (`parseMoney`); 180 movies re-parsed from stored infoboxes with `scripts/backfill-money.ts` (Parasite was ₩377.3 billion read as dollars; Endgame's budget was 356).
- **Follow-ups** ("Who composed the music for it?") reuse the movies named in the previous user message, and their titles are added to the embedded search text. A movie only mentioned in the assistant's previous answer isn't carried over; the model asks for it with `<retrieve movie="…"/>`.
- **Lists, filters, rankings, counts** are decided by Sarvam as a DB operation in the same call and executed in post-processing (step 8). An invalid operation is ignored. Smoke failures left here: the catalog has no "Epic" genre (4 cases), and the model sometimes answers instead of declaring a lookup.
- **Grounding scope:** grounding checks only Sarvam's own text. Rows rendered from a DB operation are correct by construction and are not checked.
- **DB operations are for lists, rankings and counts only.** Questions that reason over a few movies ("which is longer?", "compare X and Y") are answered from the facts already in the prompt.

Background: `docs/bugs/02-unscoped-retrieval-71pct.md`, `docs/bugs/01-linker-and-resolver-pipeline-70pct.md`.
