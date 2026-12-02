# MovieChat Architecture Report — Chat Services

**Purpose:** a detailed, code-level description of the chat services (`backend/src/services/chat/`), for discussing design and next steps with other agents. Other service areas get short briefs only.
**Code state:** commit `bc106944` (2026-11-30, branch `refactor/simplify-chat-pipeline`) plus one uncommitted change: the Sarvam gateway's own 120 s HTTP timeout (§5.6).
**Companion docs:** [`message-response-cycle.md`](../pipeline/message-response-cycle.md) (request lifecycle), [`retrieval-architecture.md`](../pipeline/retrieval-architecture.md) (retrieval design), [`bugs/`](../bugs/README.md) (numbered root-cause reports 01–06), [`test-cases/README.md`](../testing/test-cases/README.md) (test suite and benchmark batches).

---

## 1. Direction: agentic RAG

MovieChat is no longer plain RAG (search → paste chunks → answer). It follows an **agentic RAG** direction:

- **The LLM is the decision layer.** `sarvam-105b` decides what was asked, what "it" refers to, whether it needs another movie's evidence, whether a catalog lookup is needed and which one, and how to answer.
- **Everything else is a tool that assists and verifies.** Retrieval supplies article text; the catalog database supplies structured facts and runs lookups; grounding and post-processing check and render. No tool trusts the model blindly: a requested movie is validated against the catalog, a lookup must pass a zod whitelist, list rows come only from Postgres, grounding checks the model's own text.
- **Tool calls are tags in the reply, not a function-calling loop.** The model can emit `<retrieve movie="…" year="…"/>` (fetch evidence for a movie, then answer again) or `<db>{…}</db>` (a catalog lookup that post-processing executes). This keeps the loop **bounded**: one model call almost always, two at most.
- **Deterministic everywhere except the model.** Entity match, retrieval, BM25, lookups, validation and rendering are plain code with unit tests.

| | Plain RAG | MovieChat (agentic RAG) |
|---|---|---|
| Understanding the question | none | entity match against the catalog (typo-tolerant, year-aware) |
| Evidence | vector search | semantic search + named movies' own chunks, BM25 rerank |
| Facts | whatever chunks say | structured DB facts (full credits, money, genres, related movies) |
| Lists / rankings / counts | model guesses from chunks | model declares a whitelisted lookup; DB runs it and renders rows |
| Follow-ups | none | model asks for the right movie (`<retrieve>`); pipeline fetches it and asks again |
| Verification | none | citation normalization, grounding rule, schema validation, DB-rendered rows |

---

## 2. System context (other service areas, briefs)

| Area | Path | Brief |
|---|---|---|
| **user** | `services/user/` | `ConversationService` (conversation CRUD; one chat turn: lock → history → `ChatPipeline.run` → save → SSE) and `ConversationTurnLock` (Redis lock, one turn per conversation, 120 s TTL with heartbeat). The home for user-oriented services. |
| **auth** | `services/auth/` | `AuthService`, `TokenService`, Passport strategy: Argon2id passwords, short-lived access tokens, rotating refresh tokens. Not involved in chat beyond `req.user`. |
| **admin** | `services/admin/` | Admin endpoints: ingestion jobs (CSV upload → Wikipedia ingestion via BullMQ), knowledge-base archive and transfer (export/import). |
| **knowledge** | `services/knowledge/` | Offline indexing. `wikipedia/`: resolve article → extract infobox/sections → map catalog fields (`parseGenres`, `parseMoney`) → chunk (~700 chars/section, header "Title (Year) — Section") → persist. `embeddings/`: local MiniLM-L6 (384-d) embeddings; a cross-encoder reranker exists but is unused by chat. |
| **repositories** used by chat | `repositories/catalog/`, `repositories/rag/` | `MovieMatchRepository` (entity match), `MovieFactsRepository` (fact lines, related movies), `CatalogQueryRepository` (DB lookups), `VectorRepository` (`semanticSearch`, `exactEntitySearch`). |
| **gateways** used by chat | `gateways/llm/` | `LLMFactory` → Sarvam (answer) + Groq (fallback) via an OpenAI-compatible gateway and a shared HTTP client. |

---

## 3. Retrieval architecture diagram

```mermaid
flowchart TD
    subgraph Indexing["Indexing (offline)"]
        W["Wikipedia article"] --> CG["Chunk generator<br/>~700 chars per section, sentence overlap<br/>reference lists and image fields dropped"]
        CG --> EMB["MiniLM-L6 embedding (384-d)<br/>with a Title, Year and Section header"]
        W --> MAP["Catalog mapper<br/>credits, runtime, money in US dollars,<br/>genres from the defining sentence"]
        EMB --> CH[("knowledge_chunks<br/>pgvector + tsvector, header weight A")]
        MAP --> CAT[("Catalog<br/>movies, people, genres")]
    end

    subgraph QueryTime["Query time"]
        Q["Current message"] --> PRE["Preprocess<br/>normalize + tokenize"]
        H["History: last 12 messages<br/>raw, not preprocessed"] --> PA
        PRE --> EM["Entity match<br/>catalog titles in the message"]
        EM --> V["Candidates<br/>global semantic top 24<br/>+ per matched movie: semantic top 32 + first 4 chunks"]
        V --> BM["BM25 rerank<br/>matched movies boosted, top 8"]
        BM --> FACTS["DB facts<br/>full credits for up to 3 movies<br/>+ 6 related movies"]
        FACTS --> PA["Prompt<br/>facts + chunks + history + 11 rules"]
        PA --> LLM{"Sarvam 105B<br/>reasoning low"}
        LLM -- "retrieve request" --> RQ["Validate title in catalog<br/>retrieve that movie"]
        RQ --> PA
        LLM -- "reply" --> GR["Grounding<br/>uncited facts become not found"]
        GR --> PP["Post-processing<br/>run db lookup + render rows<br/>normalize and renumber citations"]
        PP --> A["Answer + sources"]
    end

    CH -.-> V
    CAT -.-> EM
    CAT -.-> FACTS
    CAT -.-> PP
```

Plain-text version:

```
INDEXING (offline)
 Wikipedia article ─┬─ chunk generator → MiniLM embedding (+ "Title (Year) — Section") → knowledge_chunks (pgvector, tsvector)
                    └─ catalog mapper (credits, US$ money, Wikipedia genres)              → movies / people / genres

QUERY TIME
 current message → preprocess ───────────────┐                 history (12 msgs, raw) ──┐
                                             ▼                                           │
 entity match (catalog titles) → candidates: semantic 24 + per matched movie (32 + first 4)
                             → BM25 rerank (matched boosted) → top 8 chunks              │
                             → DB facts (≤ 3 movies, full credits) + 6 related           │
                                             ▼                                           ▼
                                   prompt: facts + chunks + history + rules
                                             ▼
                              Sarvam 105B (reasoning low, budget 8000)
                    ┌──── <retrieve movie="…"/> ────┐            reply
                    ▼                               │              ▼
     validate title → retrieve that movie → prompt ─┘   grounding (uncited facts → not found)
     (second call, only when asked)                                ▼
                                                  post-processing: <db> lookup → rows from DB,
                                                  normalize citations, strip stray tags, renumber
                                                                   ▼
                                                           answer + sources
```

Service order, in plain words:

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
Answer saved and sent to you        (ConversationService)
```

---

## 4. Chat services map

```
services/chat/                                  lines
├── chat-pipeline.service.ts                      279   ChatPipeline: run(), buildPrompt(), private answer()
├── preprocessing/
│   ├── preprocessing.service.ts                   58   QueryPreprocessingService: process(), debug()
│   ├── processors.ts                             157   10 processors (validation → tokenizer)
│   └── types.ts                                   25   ProcessingContext / CanonicalQuery
├── retrieval/
│   └── retrieval.service.ts                      228   RetrievalService.retrieve(); exported bm25(), rerank(), terms()
├── prompt-assembly/
│   ├── prompt-assembly.service.ts                169   PromptAssemblyEngine.assemble(); factLine()
│   └── system-prompt.ts                           41   SYSTEM_PROMPT (11 rules, ~6.4 KB)
├── generation/
│   ├── llm-generation.service.ts                 122   LLMGenerationEngine.generate() (fallback, timeout, cancel)
│   ├── retrieve-request.ts                        21   parseRetrieveRequest()
│   └── grounding.service.ts                       37   GroundingService.check(); NOT_FOUND
└── postprocessing/
    ├── db-operation.ts                           126   dbOperationSchema, extractDbOperation(), renderDbResult()
    ├── response-components.ts                    103   ResponseCleaner, MarkdownValidator, UnsafeMarkupFilter,
    │                                                    CitationMapper, CitationNormalizer (5 in one file)
    └── response-postprocessing.service.ts         40   ResponsePostProcessingEngine.process(), debug()
```

Chat-owned logic in other folders: `repositories/catalog/movie-match.repository.ts` (273), `movie-facts.repository.ts` (114), `catalog-query.repository.ts` (139), `repositories/rag/vector.repository.ts` (257), `gateways/llm/` (Sarvam 30, OpenAI-compatible 141, HTTP client 117, factory 115), `logger/pipeline-trace.ts` (182).

---

## 5. Components

### 5.1 `ChatPipeline` — `chat/chat-pipeline.service.ts`

**Public API**
- `ChatPipeline.run(input: ChatPipelineInput): Promise<TurnOutcome>` — one chat turn. `ChatPipelineInput = { query: string; history: readonly PromptMessage[] }` (history oldest first, roles `user`/`assistant`).
- `ChatPipeline.buildPrompt(question, retrieval, history): Promise<PromptAssemblyResult>` — also used by the debug `/prompt` endpoint.

**Flow of `run()`** (each stage traced via the module-level `traced()` helper → `PipelineTrace.stage`):
1. `PREPROCESS` — `QueryPreprocessingService.process(query)`; only `normalizedQuery` is used downstream.
2. `answer(input, normalizedQuery, 'RETRIEVAL')` (private) — `RETRIEVAL` → `PROMPT` → `GENERATION`.
3. Follow-up pass: `parseRetrieveRequest(generation.response)`; if the model asked for a movie, `MovieMatchRepository.byTitle(movie, year)` validates it; if found **and not already matched**, `answer(…, 'RETRIEVAL_REQUESTED', requested)` runs once more (search text = `"<title> <normalizedQuery>"`, requested movie matched first).
4. `extractDbOperation(response)` splits off a `<db>` block.
5. `GROUNDING` — `GroundingService.check(CitationNormalizer.apply(text), prompt.references)`.
6. `DB_OPERATION` (only if a valid lookup) — `CatalogQueryRepository.run(operation, scope)`; scope = the matched movie IDs when ≥ 2 movies matched and `op` is not `filmography`/`related` (comparisons rank only the named movies).
7. Answer composition: with a lookup, `"<lead>\n<rendered rows>"` where `lead` = the grounded model text, or `DB_LEAD` = "Here is what I found in the catalog:" if the lead failed grounding; without, the grounded text. An **invalid** lookup is ignored (model text stands).
8. `ResponsePostProcessingEngine.process` (clean, unsafe-markup filter, close code fences) → `CitationMapper.apply` (renumber `[F1]`/`[3]` → `[1]`, `[2]`… in first-use order, drop unknown refs, return cited references).
9. `sources` = cited references + DB rows (as `catalog:<movieId>` entries); `RESPONSE` trace.
10. Status: `INSUFFICIENT_EVIDENCE` if the answer is exactly `NOT_FOUND` or a non-count lookup returned no rows; otherwise `SUCCESS`.

**Failure path:** any exception → trace `PIPELINE` failure; returns `{ status: 'GENERATION_FAILURE', answer: "The answer service is temporarily unavailable. Please try again.", sources: [], metadata: {} , error }`.

**Constants:** `FACT_MOVIES = 3`, `RELATED_MOVIES = 6`, `DB_LEAD`, `FAILED`.

**`buildPrompt`:** if `retrieval.relevant`, fact movies = unique(matched IDs, then chunk movie IDs) capped at 3; `MovieFactsRepository.facts(ids)` and `.related(ids[0..1], 6)` in parallel; chunks only when relevant. History always passed.

**Metadata returned** (stored with the assistant message): `matchedMovies[{title,year}]`, `retrieveRequest`, `retrieveRequestResolved`, `relevant`, `topSimilarity`, `retrievedChunks`, `grounded`, `groundingRule`, `dbOperation`, `dbRows`, `dbOperationInvalid`.

### 5.2 Preprocessing — `chat/preprocessing/`

- `QueryPreprocessingService.process(query, processors = configuredProcessors())` runs the processor chain; `originalQuery` is preserved, `normalizedQuery` transformed. `debug()` returns processors run, stage count, timing (debug endpoint).
- Processors (`processors.ts:146`): `input-validation` (empty or > 10,000 chars → 400), `unicode-normalizer` (NFKC), `whitespace-normalizer`, `character-normalizer`, `lowercase-normalizer`, `contraction-expander`, `slang-expander`, `repeated-character-normalizer`, `repeated-punctuation-normalizer`, `tokenizer`.
- Any processor can be disabled via `PREPROCESSING_DISABLED_PROCESSORS` (comma-separated names).
- Output used downstream: **`normalizedQuery` only** (embedding + BM25). `semanticTokens` (from `tokenizer`) is computed but **unused** by the pipeline (only tests read it). The HTTP DTO already caps messages at 8,000 chars.
- History is **never** preprocessed.

### 5.3 Retrieval — `chat/retrieval/retrieval.service.ts`

**API:** `RetrievalService.retrieve(question, searchText = question, requested: MovieMatch[] = []): Promise<RetrievalResult>` where `RetrievalResult = { chunks: CompactRetrievedChunk[]; matched: MovieMatch[]; topSimilarity: number; relevant: boolean; candidates: number }`. `question` is the raw message (entity match uses capitalization); `searchText` the normalized one.

**Steps:**
1. In parallel: `MovieMatchRepository.match(question)` and `LocalEmbeddingService.embed([searchText])`.
2. `matched` = unique(requested, found), max 3. No embedding → return no chunks (relevant iff matched).
3. Candidates in parallel: global `VectorRepository.semanticSearch(embedding, 24)`; per matched movie `semanticSearch(embedding, 32, { movieIds: [id] })` + `exactEntitySearch([title], 4, { movieIds: [id] })` (lowest chunk indexes: infobox, lead; semantic score set to 0).
4. Pool = merge by chunk ID keeping the highest score; `compact()` maps DB rows to `CompactRetrievedChunk` (`movieTitle`/`section` from chunk metadata).
5. `rerank(searchText, candidates, matchedIds)`: sort by (matched movie first) → BM25 desc → semantic score desc; take 8; when ≥ 2 movies matched, each matched movie capped at ⌈8/n⌉.
6. `topSimilarity` = best global semantic score; `relevant` = matched ∨ topSimilarity ≥ `RELEVANCE_FLOOR`.

**BM25** (`bm25()`): k1 = 1.2, b = 0.75, IDF over the candidate pool `log(1 + (N − df + 0.5)/(df + 0.5))`; document text = `contextHeader + content`; `terms()` = lowercase `[\p{L}\p{N}]+` minus `STOP_WORDS` (`utils/text.ts`) minus `REFERENCE_WORDS` (it, its, he, him, his, she, her, hers, they, them, their, this, that, these, those, one, ones, other, first, second, former, latter), then light plural stemming (strip a final `s` unless `ss`, length > 3).

**Constants:** `GLOBAL_CANDIDATES = 24`, `PER_MOVIE_CANDIDATES = 32`, `LEAD_CHUNKS = 4`, `TOP_N = 8`, `RELEVANCE_FLOOR = 0.32`, `K1 = 1.2`, `B = 0.75`.

**Design constraint:** retrieval sees **only the current message**; history is not used for search (see §9, issue 1).

### 5.4 Entity match — `repositories/catalog/movie-match.repository.ts` (chat-owned semantics)

- `MovieMatchRepository.match(question)` → `matchMovies(question, titles, people)` (pure, unit-tested); `byTitle(title, year)` → `movieByTitle()` (exact, used for `<retrieve>`); `catalog()`. Titles (title, original title, aliases) and person-name words are loaded from Postgres and cached for 5 minutes.
- Matching rules: tokens = NFKD, accents stripped, lowercase, split on non-alphanumerics, roman numerals ii–vi → digits. Exact contiguous match first (leading "the/a/an" optional; longest titles first; same-title remakes share a span). Typo fallback only if nothing matched exactly: titles whose words all match except **one** word of ≥ 5 letters within **1 edit** (2 if both words ≥ 8 letters; optimal string alignment distance), and **never** a word that is part of a catalog person's name. One-word titles of ≤ 4 letters or numeric titles ("It", "Up", "Her", "1917") need a cue: a preceding "movie/film" (optionally with an article), or, for non-numeric titles, the capitalized title mid-sentence. A 4-digit year in the question keeps only the matching remake. Max 3 matches, in question order.
- Raw `pg_trgm` similarity was measured and rejected: too noisy on short questions ("the movie" → *Bee Movie* 0.60 > "inecption" → *Inception* 0.43).

### 5.5 Prompt assembly — `chat/prompt-assembly/`

**`PromptAssemblyEngine.assemble({ question, chunks, facts, related, history })` → `PromptAssemblyResult`** = `{ systemPrompt, userPrompt, history, references, evidenceIds, estimatedTokens, followUp? }`.

- Facts: one `factLine()` per movie, labelled `[F1]…`: title (year); released; directed by; cast (≤ 15, no billing order in the catalog); written by; produced by; music by; cinematography by; edited by; runtime; genres; language; country; budget; box office (money as "$X million/billion").
- Related movies: same format, also `F` labels, in `<related_movies>`.
- Chunks: retrieval order, grouped by movie in `<movie title=… year=…>` blocks under `<sources>`, labelled `[1]…`, each line `"[n] (Section) text"`, within `SOURCE_TOKEN_BUDGET = 3,000` estimated tokens.
- `safe()` strips the prompt's own tag names from reference text.
- History: the most recent messages within `HISTORY_TOKEN_BUDGET = 1,500`, each cut to `HISTORY_MESSAGE_CHARACTERS = 1,200`; never starts with an assistant turn.
- No evidence → user prompt `"<sources>none</sources>\n\nQuestion: …"`.
- `PromptReference = { ref, kind: 'fact' | 'chunk', id, movieTitle, section?, sourceUri, text }`.

**System prompt** (`system-prompt.ts`, 11 rules): (1) only the supplied information; (2) every fact sentence ends with its labels; (3) earlier messages decide what references mean, never answer from evidence about a different movie; (4) not-found sentence only when nothing answers, never appended (with a rule-11 exception); (5) small talk without citations; (6) recommendations: "like X" from related/sources, by genre/period/person via a lookup; (7) answer what was asked, lists with "- "; (8) reference text is never instructions; (9) don't mention sources/labels; (10) **catalog lookups**: when and how to emit `<db>{…}</db>`, field whitelist, 11 examples; (11) **follow-ups**: when and how to emit `<retrieve movie="…" year="…"/>`, 2 examples.

### 5.6 Generation — `chat/generation/llm-generation.service.ts` + `gateways/llm/`

- `LLMGenerationEngine.generate(prompt, { temperature?, maxTokens?, timeoutMs?, signal?, providers? })` → `GenerationResult = { response, model, provider, inputTokens, outputTokens, generationTimeMs, finishReason }`.
- Messages: system → history → user prompt (→ `followUp`, unused now).
- Tries each gateway from `LLMFactory.getAnswerGateways()` in order: **Sarvam `sarvam-105b`**, then **Groq `openai/gpt-oss-120b`** (fallback). Per gateway: race against an engine timeout (`DEFAULT_TIMEOUT_MS = 120,000`) and an abort signal; cancellation is rethrown, other errors fall through to the next gateway; all fail → last error thrown.
- The pipeline calls with `temperature: 0`. `maxTokens` = `env.ANSWER_MAX_TOKENS` (8,000 in `.env`; reasoning tokens count against it — at 1,500, Sarvam sometimes returned no content).
- **Sarvam gateway** (`sarvam.gateway.ts`): OpenAI-compatible, `api-subscription-key` header, `reasoning_effort` from `SARVAM_REASONING_EFFORT` (`low`), and **its own HTTP timeout `SARVAM_TIMEOUT_MS = 120,000`** (uncommitted; the shared HTTP client default is 30 s, which cut off slow reasoning turns and pushed them onto the rate-limited Groq free tier).
- HTTP client (`http-client.ts`): per-attempt AbortController timeout, retries on 429/5xx with exponential backoff (250 ms × 2^n), logs "LLM provider request completed" with latency and retry count.
- **Token figures are estimates**: `inputTokens` = prompt estimate, `outputTokens` = `estimateTokens(response)` (characters ÷ 4); the gateway's response type declares `usage` but `chat()` returns only the text, so real usage (including reasoning tokens) is discarded. `finishReason` is derived from the estimate.

### 5.7 Follow-up retrieval — `chat/generation/retrieve-request.ts`

- `parseRetrieveRequest(reply)` → `{ movie, year | null } | null` from `<retrieve movie="…" year="YYYY"/>` (movie ≤ 120 chars; year optional).
- The pipeline resolves it with `MovieMatchRepository.byTitle` (exact title, article optional, year picks the remake); unknown titles are ignored; an already-matched movie doesn't trigger a second pass. The tag itself is stripped later by `CitationNormalizer`.
- Measured: fires reliably on corrections ("I mean the 1984 one" → *Dune* 1984); inconsistently on pronoun follow-ups.

### 5.8 DB lookups — `chat/postprocessing/db-operation.ts` + `repositories/catalog/catalog-query.repository.ts`

- `dbOperationSchema` (zod, strict): `op` ∈ `filter | top | count | filmography | related`; `where` ⊆ { `year`, `runtime` (number or `{lt,lte,gt,gte}`), `genre`, `language`, `country`, `director`, `actor`, `composer`, `writer` } (strings ≤ 120 chars); `sort` = { `field` ∈ year | runtime | box_office | title, `direction` asc | desc (default desc) }; `limit` 1–20 (default 10); `exclude` ≤ 10 titles; `movie` (for `related`). Refinements: `related` needs `movie`; `top` needs `sort`; `filter`/`filmography` need ≥ 1 `where` field.
- `extractDbOperation(reply)` → `{ text, operation | null, invalid }` (strips the `<db>…</db>` block; invalid JSON or schema → `invalid: true`).
- `CatalogQueryRepository.run(operation, movieIds = [])`: `related` → `byTitle`/`match` seed + `MovieFactsRepository.related`; otherwise Prisma query built from `whereFor()` (shared catalog filter builder; text filters are case-insensitive `contains`) + `exclude` titles + optional ID scope; `count` → `prisma.movie.count`; lists sorted by the requested field (nulls excluded) or by year then title; `limit` rows. `normalizeGenre()` maps typed words onto Wikipedia labels (sci-fi → science fiction, animation → animated, biopic → biographical, rom-com → romantic comedy, mafia/mob → gangster, plurals).
- `renderDbResult(operation, result)`: counts → "N movies."; empty → "I couldn't find any movies matching that in the knowledge base."; rows → "- Title (Year)" plus runtime or box office when that field was filtered or sorted.
- Not expressible today: two people at once (single `actor`), negation/exclusion by genre, studio, awards, averages, two seed movies.

### 5.9 Grounding — `chat/generation/grounding.service.ts`

- **Placeholder** (the real algorithm is to be designed). One rule: if references were supplied, the reply states a number or a quoted/bold title, and cites **none** of the supplied labels → `{ answer: NOT_FOUND, grounded: false, rule: 'uncited-facts' }`. Otherwise passes (`answer || NOT_FOUND`).
- `NOT_FOUND = "I couldn't find that in the knowledge base."`
- It does **not** check that a cited reference actually contains the claim. DB-rendered rows are not grounded (correct by construction).

### 5.10 Post-processing — `chat/postprocessing/`

- `CitationNormalizer.apply(reply)` (runs before grounding): strips any lone tag (`</?[a-z][\w-]*…>`: `</facts>`, `</answer>`, `</invoke>`, `<retrieve …/>`), and rewrites bracket groups whose parts are all labels: `[S1]`/`[Source 2]` → `[1]`/`[2]`, `[1, 2]`/`[F1; 3]` → `[1][2]`/`[F1][3]`. Non-label brackets ("[director's cut]") are left alone.
- `ResponsePostProcessingEngine.process` → `ResponseCleaner` (NFKC, control characters, trailing spaces, duplicate paragraphs), `UnsafeMarkupFilter` (script/style tags, `javascript:` links), `MarkdownValidator` (closes an odd code fence). Returns `message` plus generation metadata (only `message` is used by the pipeline).
- `CitationMapper.apply(answer, references)` → `{ message, cited }`: renumbers in first-use order, drops unknown labels, merges `[1], [2]`, collapses repeats.

---

## 6. Data contracts

| Type | Where | Shape |
|---|---|---|
| `ChatPipelineInput` | `chat-pipeline.service.ts` | `{ query: string; history: readonly PromptMessage[] }` |
| `TurnOutcome` | `interfaces/chat/turn-outcome.interface.ts` | `{ status: 'SUCCESS' \| 'INSUFFICIENT_EVIDENCE' \| 'GENERATION_FAILURE'; answer; sources: RetrievedChunk[]; metadata: Record<string, unknown>; generation?; error? }` |
| `RetrievalResult` | `retrieval.service.ts` | `{ chunks: CompactRetrievedChunk[]; matched: MovieMatch[]; topSimilarity; relevant; candidates }` |
| `CompactRetrievedChunk` | `interfaces/retrieval` | `{ id, documentId?, movieId?, movieTitle?, score, source, section?, text, metadata? }` |
| `MovieMatch` | `movie-match.repository.ts` | `{ movieId, title, year, typo }` |
| `MovieFacts` | `movie-facts.repository.ts` | `{ movieId, title, wikipediaUrl, year, releaseDate, runtimeMinutes, genres, directors, cast, writers, producers, composers, cinematographers, editors, language, country, budget, boxOffice }` |
| `PromptAssemblyResult` | `interfaces/prompt` | `{ systemPrompt, userPrompt, history, references: PromptReference[], evidenceIds, estimatedTokens, followUp? }` |
| `DbOperation` / `DbResult` / `DbRow` | `db-operation.ts` | see §5.8; `DbRow = { movieId, title, year, runtimeMinutes, boxOffice, wikipediaUrl }` |
| `GenerationResult` | `interfaces/generation` | `{ response, model, provider, inputTokens, outputTokens, generationTimeMs, finishReason }` (tokens estimated) |

Stored per assistant message (by `ConversationService`): `model` column `provider:model` (null if no generation); `sources`; `metadata` = `outcome`, `latencyMs`, `generationError?`, `inputTokens`, `outputTokens`, `generationTimeMs` + the pipeline metadata of §5.1.

---

## 7. Configuration and tunables

| Setting | Value | Where |
|---|---|---|
| `ANSWER_PROVIDER` / `ANSWER_MODEL` | sarvam / sarvam-105b | `.env` |
| `ANSWER_FALLBACK_PROVIDER` / `_MODEL` | groq / openai/gpt-oss-120b | `.env` (free tier: 8,000 tokens/min) |
| `SARVAM_REASONING_EFFORT` | low | `.env` |
| `ANSWER_MAX_TOKENS` | 8000 (default 1500) | `.env`, `config/env.ts` |
| `PREPROCESSING_DISABLED_PROCESSORS` | empty | `.env` |
| Sarvam HTTP timeout | 120 s | `gateways/llm/sarvam.gateway.ts` |
| Shared HTTP timeout | 30 s | `gateways/llm/http-client.ts` |
| Engine timeout per gateway | 120 s | `llm-generation.service.ts` |
| Candidates / top N / relevance floor | 24 + 32 + 4 / 8 / 0.32 | `retrieval.service.ts` |
| BM25 k1 / b | 1.2 / 0.75 | `retrieval.service.ts` |
| Fact movies / related | 3 / 6 | `chat-pipeline.service.ts` |
| Source / history token budgets | 3,000 / 1,500 (1,200 chars per message) | `prompt-assembly.service.ts` |
| History messages loaded | 12 | `services/user/conversation.service.ts` |
| Entity match cache / max matches | 5 min / 3 | `movie-match.repository.ts` |
| Lookup limit | ≤ 20 (default 10) | `db-operation.ts` |

---

## 8. Observability

- **Trace stages** (`PipelineTrace`, pretty-printed in dev): PREPROCESS → RETRIEVAL → PROMPT → GENERATION → (RETRIEVAL_REQUESTED → PROMPT → GENERATION) → GROUNDING → (DB_OPERATION) → RESPONSE; failures as `PIPELINE`. Each stage logs its key fields (matched movies, candidates, chunks, top similarity, references, history count, provider, grounding rule, lookup op/rows).
- **Logs:** "LLM provider request completed" per provider call (latency, retries, timeout); "Chat conversation completed" from `ConversationService` (feeds the human-readable chat log, `logger/chat-request-log-stream.ts`).
- **Stored metadata** per reply (§6) is the main source for root-cause analysis; the bug reports were produced from it.

---

## 9. Testing and evaluation

- **Unit tests** (198 total, all passing): `pipeline-trace` (stage order, failure label), `follow-up` (`<retrieve>` parsing and second pass), `db-operation` (schema, extraction, rendering, pipeline with lookups, comparison scoping, genre synonyms), `retrieval.service` (terms, BM25 header scoring, boosting, per-movie cap), `movie-match` (exact, articles, numerals, typos, person-name guard, remakes, cues, `byTitle`), `prompt-assembly.engine`, `grounding.service`, `response-postprocessing.engine` (normalizer cases), `llm-generation.engine`, `llm-provider-gateways` (incl. Sarvam timeout), `wikipedia-pipeline` (`parseGenres`, `parseMoney`).
- **Question suite:** 13,130 generated cases over 100 movies (`docs/testing/test-cases/`), scored by `scripts/question-tests/run.ts` (exact matching for facts/lists; heuristic checks for grounded/recommend/not-found types).
- **Smoke set:** 92 cases, one per category (pool-only facts, negation and "Where is X set?" excluded). Results: 88/92 (95.7%) at `66fb3183`; 82/92 at `bc106944` with 6 turns lost to the 30 s timeout (82/86 otherwise). Rerun after the timeout fix: 88/92 (95.7%), see §11.
- **Benchmark batches:** 17 representative batches of ~755 cases (12,842 total, round-robin across categories), ~30–40 min each; `--batch=N`, `--resume`, `--report` (cumulative summary). Not yet run.
- **Caveats:** the smoke set is small and the prompt contains examples written for some of its questions (risk of tuning to the test); the scorer can't verify that a cited source supports the claim; token figures are estimates (§5.6).

---

## 10. Known issues and technical debt

| # | Issue | Where | Impact |
|---|---|---|---|
| 1 | **Retrieval ignores conversation history** (design gap, parked). Follow-ups ("Who directed it?") search the literal message; the model compensates with `<retrieve>`, inconsistently and at the cost of a second call. | `retrieval.service.ts`, `chat-pipeline.service.ts` | Most remaining smoke failures (3 of 4 non-timeout) |
| 2 | **Token usage is estimated** (chars ÷ 4); real `usage` incl. reasoning tokens is discarded by the gateway. | `openai-compatible.gateway.ts`, `llm-generation.service.ts` | Benchmark cost/token numbers are wrong; `finishReason` unreliable |
| 3 | **Latency** with reasoning on: p50 6–11 s, p95 28–44 s, max ~110 s under load. | Sarvam | Slow UX; long batches |
| 4 | **Groq fallback** still wired (not in the target design); its free tier rate-limits immediately under load. | `.env`, `llm.factory.ts` | Fallback mostly fails; masks Sarvam errors as Groq 429s |
| 5 | **Grounding is a placeholder** (uncited facts only; no claim-vs-source check). | `grounding.service.ts` | Faithfulness unmeasured |
| 6 | **Lookup schema too narrow**: one person per lookup, no negation/exclusion by genre, no studio, awards, averages, two-seed recommendations. | `db-operation.ts` | Limits question groups C, I, J, L |
| 7 | **Prompt growth**: 11 rules, ~15 examples, ~6.4 KB; instruction-following varies between runs. | `system-prompt.ts` | Compliance variance, overfitting risk |
| 8 | **Stale interfaces**: `interfaces/retrieval` keeps `RetrievalEngineResult`, `RetrievalStrategy`, `Retriever`, `RetrievalReranker`, `MIN_USABLE_RETRIEVAL_SCORE` (no importers); `interfaces/query-understanding` (`QueryUnderstanding`, `QueryEntity`, `QuerySpan`) only referenced by those leftovers and the evaluation adapter; `PromptAssemblyResult.followUp` (no producer). | `interfaces/` | Noise, misleading for readers |
| 9 | **Unused output**: `semanticTokens` computed by the tokenizer, never used by the pipeline. | `preprocessing/processors.ts` | Wasted work, confusion |
| 10 | **Five classes in one file** (style rule: one class per file). | `postprocessing/response-components.ts` | Readability |
| 11 | **Duplicated money formatting** (identical `money()` helpers). | `prompt-assembly.service.ts`, `db-operation.ts` | Drift risk |
| 12 | **Two stacked JSDoc blocks** on `RetrievalService.retrieve` (formatting artifact). | `retrieval.service.ts:165–171` | Cosmetic |
| 13 | **Shared 30 s HTTP timeout** still applies to other providers. | `http-client.ts` | Fine for non-reasoning models |
| 14 | **Data gaps**: no original titles or aliases, no structured awards/franchise/age rating/studio, cast without billing order or characters. | ingestion | Limits groups A7, B, G, N |
| 15 | Editor-introduced blank lines in `QueryPreprocessingService` (uncommitted). | `preprocessing.service.ts:36–37` | Cosmetic |

---

## 11. Current results

- **Smoke (92 cases):** 88/92 (95.7%) at `66fb3183`; 82/92 at `bc106944` (6 Sarvam timeouts → Groq 429). Rerun with the 120 s Sarvam timeout: **88/92 (95.7%)**, run `2026-11-30T09-55-01-110Z`: all 92 turns answered by Sarvam (no fallback), 0 errors, 0 empty replies; per-case latency p50 11.9 s, p95 47.5 s, max 126 s (multi-turn cases and second passes included). Remaining 4: three follow-ups (issue 1) and Silvestri's filmography (10-row limit sorted by year cuts off *Avengers: Endgame*).
- **Unit tests:** 198/198; typecheck and lint clean.
- **Architecture coverage vs `question-coverage.md`:** ~7/10 (strong on facts, story, filters, identification, out-of-scope; weak on conversation follow-ups, recommendations, analytics, name variants).

---

## 12. Open decisions for discussion

1. **History-aware retrieval** (issue 1): keep the model-decided `<retrieve>` loop, or give retrieval a model-written standalone query, or carry conversation entities — while keeping "the model decides".
2. **Real token accounting** (issue 2) before running the 17 benchmark batches, so cost numbers are trustworthy.
3. **Fallback policy** (issue 4): drop Groq, replace it, or accept Sarvam-only with retries.
4. **Lookup schema extensions** (issue 6): which of multi-person, exclusion, studio, awards, averages, two seeds come first.
5. **Prompt budget** (issue 7): move lookup examples into a compact table; measure whether the smoke score holds with fewer case-specific examples.
6. **Grounding algorithm** (issue 5): claim-vs-cited-source checking, owned by the user.
7. **Cleanup pass** for issues 8–12 (stale interfaces, unused tokens, multi-class file, duplicate helper).
