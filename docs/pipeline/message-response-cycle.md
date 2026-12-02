# Message–Response Cycle

How one chat message becomes an answer, **as the code stands**. Update this file with every change to the chat pipeline.

**Last updated:** 2026-12-02 (commit `c235f53c`, branch `main`)

**Principle: the model decides, the code assists and verifies.** The answer model chooses what was asked, what "it" refers to, whether it needs another movie or section (`<retrieve>`), and whether it needs a catalog lookup (`<db>`). The code fetches what it asks for and checks what it writes: lookups go through a whitelist, list rows come only from the database, and grounding checks the model's own text. Lookups are text tags in the reply, not provider tool calls.

## Request and response

The backend is a stateless chat API. `POST /api/chat`, body `{ query, history }`:

- `query`: the question. It must not be empty and can be at most 10,000 characters, or the API answers 400.
- `history`: earlier `{ role: 'user' | 'assistant', content }` messages, oldest first. Anything else is filtered out. The caller (the Next.js frontend) stores the conversation.

The response is a `TurnOutcome` as plain JSON (`services/chat/chat.service.ts`):

| Field | What it holds |
|---|---|
| `status` | `SUCCESS`, `INSUFFICIENT_EVIDENCE` or `GENERATION_FAILURE` (HTTP 503) |
| `answer` | The final text, with citations renumbered `[1]`, `[2]`… |
| `sources` | Cited chunks and catalog facts, then any `<db>` rows |
| `metadata` | What the turn did: `matchedMovies`, `retrieveRequests`, `relevant`, `topSimilarity`, `retrievedChunks`, `droppedByFloor`, `grounded`, `dbOperation`/`dbRows`, `dbErrors`, `dbOperationInvalid` |
| `generation` | `{ text, model, durationMs, finishReason, usage? }` from the last model call |

## Flow

```
POST /api/chat { query, history }
  ▼
ChatController.answer            validate the body
  ▼
ChatService.run
  │ 1. Preprocess    QueryNormalizer.normalize(query) → search text
  │ ┌─ answer() ──────────────────────────────────────────────────┐
  │ │ 2. Retrieve    movie match + follow-up carry-over           │
  │ │                → vector + full-text candidates → pin intros │
  │ │                → chunk floor → BM25 + RRF → top 8           │
  │ │ 3. Prompt      catalog facts F1… + chunks 1… + history      │
  │ │ 4. Generate    answer model (fallback on failure)           │
  │ └─────────────────────────────────────────────────────────────┘
  │    <retrieve movie="…" [section="…"]/>?  → answer() again for that movie (up to 3 rounds)
  │ 5. Parse         take out <db>, normalise citations
  │    invalid <db>? → send the reason back to the model once
  │ 6. Ground        reply states facts but cites nothing → NOT_FOUND
  │ 7. DB lookup     run the <db> operation, render the rows after the lead-in
  │ 8. Finish        clean, strip unsafe markup, renumber citations
  ▼
TurnOutcome (JSON)
```

## Stages

| # | Stage | Code | What it does |
|---|---|---|---|
| 1 | Preprocess | `1Preprocessing/queryNormalizer.service.ts` | Normalises **the current message only** (NFKC, whitespace, zero-width characters, curly quotes and dashes, lowercase, contractions, repeated letters and punctuation). The result is only used as search text. The model gets the original message, and the history is passed through raw. |
| 2 | Retrieve | `2Retrieval/retrieval.service.ts`, `constants.ts` | See **Retrieval** below. |
| 3 | Prompt | `chat.service.ts` `buildPrompt`, `3PromptAssembly/` | Catalog facts for up to 3 movies (matched movies first, then the chunks' movies), read as graph nodes (`MovieMetadataRepository.lookup({ kind: 'node', depth: 2 })`) and written as `<facts>` lines `[F1]…`: credits, runtime, genres, language, country, budget, box office. Chunks are added in rank order within a 3,000-token budget and grouped by movie as `<sources><movie title year>[1] (Section) text…`. With no evidence the prompt carries `<sources>none</sources>`. The user message is the evidence followed by `Question: …`. History keeps the newest messages within 1,500 tokens. Each message is cut to 1,200 characters at a sentence end, and the history never starts with an assistant message. The system prompt (`systemPrompt.ts`) is provider-neutral Markdown: Information, Answering, Citations, Conversation, Operations (`<retrieve>`, `<db>`) and Examples. |
| 4 | Generate | `4Generation/generation.service.ts` | Any OpenAI-compatible `/chat/completions` endpoint: `ANSWER_URL`/`ANSWER_API_KEY`/`ANSWER_MODEL`, plus an optional `FALLBACK_*` (all three or none). Temperature 0, `ANSWER_MAX_TOKENS` (default 1,500; `.env.example` 8,000 because reasoning counts against it), optional `REASONING_EFFORT`. There's one retry on 429, 5xx or a network error (wait for `Retry-After`, capped at 5 s, or about 1 s with jitter). A 120 s timeout, other 4xx errors or an empty reply move straight to the fallback. `<think>` blocks are stripped, so a reply that only reasons counts as empty. |
| — | `<retrieve>` loop | `chat.service.ts` `run` | If the reply holds `<retrieve movie="…" year="…" section="…"/>`, the movie is resolved by title match and the turn runs retrieve → prompt → generate again with that movie pinned (and the whole section, up to 12 chunks, if one was asked for). At most 3 rounds. The loop stops when a request repeats, when the movie can't be resolved, or when a movie that is already matched is asked for without a section. The requests are listed in `metadata.retrieveRequests`. |
| 5 | Parse | `5Postprocessing/postprocessing.service.ts` `parse` | Takes out `<db>{…}</db>` and validates it with the zod whitelist (see **Catalog lookups**). Normalises citation styles (`【n】`, `[S1]`, `[Source 2]`, `[1, 2]` become `[1][2]`) and removes stray tags. If the lookup is invalid, the model gets the reason (field, message, value sent) and is asked once (`DB_RETRIES` = 1) for a corrected block. The reasons go in `metadata.dbErrors`. |
| 6 | Ground | `chat.service.ts` `ground` | One rule: if evidence was given and the reply states a fact (a digit, a quoted title or bold text) without citing any known label, the answer becomes `NOT_FOUND`. Small talk and cited answers pass. Rows from a lookup are never grounded, because they come from the database. |
| 7 | DB lookup | `MovieMetadataRepository.lookup({ kind: 'query' })`, `PostprocessingService.listRows` | Runs the operation on Postgres. When the question matched two or more movies and the lookup names no titles (and isn't `filmography` or `related`), only the matched movies are ranked. The rows are rendered as `- Title (Year)[, runtime / box office]` after the model's lead-in. If the lead-in failed grounding, `Here is what I found in the catalog:` is used instead. A count renders as `N movies.` An invalid lookup that is still invalid after the retry is dropped. If the model's text was only a lead-in (empty, or ending in `:`), the answer becomes `I couldn't run that lookup on the catalog…`. |
| 8 | Finish | `PostprocessingService.finish` | Cleans whitespace, control characters and repeated paragraphs. Removes `<script>`/`<style>`. Link targets other than http(s)/mailto become `about:blank`. Closes an open code fence. Renumbers the cited labels `[1]`, `[2]`… in order of first use, drops unknown labels and returns only the cited references. |

## Retrieval

`RetrievalService.retrieve`, constants in `2Retrieval/constants.ts`:

1. **Movie match**: `MovieMetadataRepository.lookup({ kind: 'match' })` matches the question against catalog titles, original titles and aliases on word boundaries (cached for 5 minutes). Accents are folded, a leading article is optional and roman numerals count as digits. When nothing matches exactly, a word of 5 or more letters can be 1–2 edits off, unless the word is a person's name. A year in the question picks the remake.
2. **Follow-up carry-over**: when the question uses a reference word ("it", "that", "the other"…) and names no movie, the code walks back through earlier user messages (newest first) to the last one that names a movie. Those movies become the focus movies, and their titles are added to the embedded text. Movies the model asks for with `<retrieve>` come first. At most 3 focus movies (`MAX_MATCHED`).
3. **Candidates** (all in parallel; `repositories/movieChunks/`):
   - vector search (MiniLM, pgvector HNSW, `ef_search` 200): top 24 overall and top 32 for each focus movie
   - full-text search (`search_vector`, ranked by `ts_rank_cd`): top 24 overall and top 16 for each focus movie, without the focus movies' own title words
   - the first 4 chunks (infobox, lead) of each focus movie
   - the requested section, if any
4. **Pinned**: each focus movie's first 2 intro chunks (1 when 3 movies matched) and the requested section go ahead of the ranked chunks.
5. **Rank**: drop unpinned chunks with similarity below 0.25 that have no keyword hit (`droppedByFloor`). Score the rest with in-memory BM25 over `contextHeader + text` (stop words and reference words removed, simple singulars), fused with the meaning rank (RRF, k = 60). Focus movies' chunks go first. Keep the top 8, and when several movies matched, cap each at ⌈8/n⌉.
6. **Relevance**: evidence goes into the prompt only when there is a focus movie, or when the top similarity is at least 0.42, a question keyword appears in the top 10 matches, and the question isn't an "it" with no earlier messages. Otherwise the prompt carries no evidence, and the model asks which movie is meant or says it only helps with movies.

## Catalog lookups (`<db>`)

The model writes a one-line lead-in, then `<db>{…}</db>`. Whitelist (zod, `postprocessing.service.ts`):

- `op`: `filter` | `top` | `count` | `filmography` | `related`
- `where`: `year`, `runtime` (number or `lt`/`lte`/`gt`/`gte`), `genre`, `language`, `country`, `collection`, `company`, `subject`, `director`/`actor`/`composer`/`writer` (one name, or a list that must all be credited), `title` (rank or filter only these movies), `not` (leave out genres, studios, subjects or people)
- `sort`: `year` | `runtime` | `box_office` | `title`, with a direction (a bare field name is accepted); `limit` 1–20 (default 10); `exclude` titles; `movie` (only for `related`)
- Rules: `top` needs a `sort`, `filter` and `filmography` need a `where`, and `related` needs a `movie`.

Person filters match unaccented, lower-cased names. Company and subject filters match word by word, in the singular. `related` resolves its seed by title and ranks by shared director ×3, each shared actor ×2 (up to 3), genre overlap, then the nearest year.

## Outcomes

| Status | When |
|---|---|
| `SUCCESS` | Anything else, including small talk and "I only help with movies" |
| `INSUFFICIENT_EVIDENCE` | The answer is `I couldn't find that in the knowledge base.` or the can't-run-lookup sentence, or a non-count lookup returned no rows |
| `GENERATION_FAILURE` | Any stage threw (logged as `Chat turn failed`). The answer is "The answer service is temporarily unavailable. Please try again." and the HTTP status is 503. |

## Models

| Model | Job |
|---|---|
| `Xenova/all-MiniLM-L6-v2` (local, `backend/models`) | Embeds questions. Ingestion uses it for chunks too (`services/ingestion/localEmbedding.service.ts`). |
| Answer model (`ANSWER_MODEL`) | Writes the answer and decides `<retrieve>` and `<db>`. `.env.example` uses Cloudflare `@cf/openai/gpt-oss-120b`. Sarvam `sarvam-105b` works too. |
| Fallback (`FALLBACK_MODEL`, optional) | Used when the answer model fails. `.env.example` uses Groq `openai/gpt-oss-120b`. |

The model makes no other calls: there is no query rewriting, planner, reranker model or intent classifier.

## Results and open issues

The latest runs are in [`../bugs/`](../bugs/README.md). The gap batch scored 400/440 (90.9%) in report 11, and batch 1 scored 482/512 (94.1%) in report 10. The planned next step for lookups is in [`../plans/catalog-lookup-plan.md`](../plans/catalog-lookup-plan.md).
