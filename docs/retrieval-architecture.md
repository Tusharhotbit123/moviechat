# Retrieval Architecture

The retrieval design we are building, decided 2026-11-27. Stages marked **(target)** are not built yet; see [Status](#status). For the full message cycle as it runs today, see [`message-response-cycle.md`](message-response-cycle.md).

**Principle:** the LLM (Sarvam) is the decision layer; retrieval, the database, grounding and post-processing assist and verify (whitelisted lookups, DB-only rows, grounding on the model's text).

**In one line:** an intent model separates small talk from movie questions; movie questions get article text from **semantic search + entity match**, reranked with **BM25**, and structured data (catalog, metadata, related movies) from the **database**. No other models in retrieval: no linker, no resolver, no query rewriting, no cross-encoder, no fallback LLM.

## Diagram

```mermaid
flowchart TD
    subgraph Indexing["Indexing (offline): built"]
        W["Wikipedia article"] --> CG["Chunk generator<br/>~700 chars per section, sentence overlap<br/>reference lists and image fields dropped"]
        CG --> ENR["Enrichment (target)<br/>link each chunk to its movie metadata:<br/>title, year, original title, aliases, section, people"]
        ENR --> EMB["Local embedding<br/>MiniLM-L6, 384-d<br/>Title, Year and Section header"]
        EMB --> DB[("Postgres knowledge_chunks<br/>pgvector + tsvector on enriched text<br/>+ trigram index on titles")]
    end

    subgraph QueryTime["Query time"]
        Q["Current message"] --> PRE["Preprocess<br/>normalize + tokenize<br/>(current message only)"]
        H["History: last 12 messages<br/>raw text, not preprocessed"] --> PA
        PRE --> INT{"Intent (target)<br/>local zero-shot<br/>nli-deberta-v3-xsmall"}
        INT -- "small talk" --> PA
        INT -- "movie question" --> V
        INT -- "movie question" --> E

        subgraph Retrieval["Retrieval (target)"]
            V["Semantic search<br/>pgvector + MiniLM"]
            E["Entity match = database search<br/>over enriched chunk metadata<br/>(fuzzy, year-aware via pg_trgm)"]
            V --> BM["BM25 rerank<br/>over all candidates"]
            E --> BM
        end

        E --> DBQ[("Database, no model<br/>catalog facts + full credits<br/>related movies<br/>filters / rankings / counts")]
        DBQ --> PA
        BM --> PA["Prompt assembly<br/>facts + chunks grouped by movie + history"]
        PA --> LLM["Generate<br/>one Sarvam call, plain text with refs"]
        LLM --> GR["Grounding<br/>algorithm to be decided"]
        GR --> PP["Post-processing<br/>run the LLM's DB operation and render rows<br/>clean + renumber citations"]
        PP --> DBOP[("CatalogRepository<br/>whitelisted filter / sort / count /<br/>filmography / related")]
        DBOP --> PP
        PP --> A["Answer + sources"]
    end

    DB -.-> V
    DB -.-> E
```

Plain-text version:

```
 INDEXING (offline, built)
 Wikipedia article → chunk generator (~700 chars/section) → enrichment (target: link to movie metadata)
                   → MiniLM embedding → Postgres (pgvector + tsvector on enriched text + trigram on titles)
                                                                                     ┊
 QUERY TIME                                                                           ┊
 current message                     history (last 12 messages, raw) ──┐               ┊
   │                                                                   │               ┊
   ▼                                                                   │               ┊
 Preprocess (current message only)                                     │               ┊
   │                                                                                  ┊
   ▼                                                                                  ┊
 Intent (target) ── local zero-shot, nli-deberta-v3-xsmall                            ┊
   │ small talk ─────────────────────────────────────────┐                            ┊
   │ movie question                                       │                            ┊
   ▼                                                      │                            ┊
 ┌─ Retrieval (target) ────────────────────────────┐     │                            ┊
 │  Semantic search (pgvector + MiniLM) ◄┄┄┄┄┄┄┄┄┄┄┼┄┄┄┄┄┼┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┤
 │  Entity match (DB search, enriched) ◄┄┄┄┄┄┄┄┄┄┄┼┄┄┄┄┄┼┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┘
 │              │ candidates                       │     │
 │              ▼                                  │     │
 │  BM25 rerank                                    │     │
 └──────────────┬──────────────────────────────────┘     │
                │   Database (no model): catalog facts,   │
                │   full credits, related movies,         │
                │   filters / rankings / counts ──┐       │
                ▼                                 ▼       │
                ▼                                         │
 Prompt assembly (facts + chunks + history)  ◄────────────┘  ◄── history  (small talk: no evidence)
                ▼
 Generate (one Sarvam call, plain text with [refs])
                ▼
 Grounding (algorithm to be decided)
                ▼
 Post-processing (run the LLM's DB operation → CatalogRepository → render rows; clean + renumber citations)
                ▼
 Answer + sources
```

## Flow in one paragraph

The current message is normalized and passed to a local intent model that decides whether it is small talk or a movie question. History (the last 12 messages) is **not** preprocessed: it goes into the prompt as raw text, trimmed to 1,200 characters per message and 1,500 tokens in total. Small talk goes straight to the prompt with no evidence. For a movie question, two candidate sources run against the chunk table: **semantic search** (nearest chunks by MiniLM embedding) and **entity match** (chunks of the movies named in the question). The combined candidates are **reranked with BM25**, and the top chunks, plus catalog facts for their movies, are rendered into one prompt with numbered sources. One Sarvam call answers from that prompt only, resolving "it" or "that director" from history. Grounding checks the reply, and post-processing maps the `[n]` citations back to sources.

## Files

All paths are relative to `backend/src/`.

### Orchestration

| File | What it does | Status |
| --- | --- | --- |
| `services/chat/chat-pipeline.service.ts` | Runs the stages in order for one turn: preprocess → prompt → generate → ground → post-process. Logs a trace per stage when `DEBUG_PIPELINE=true`. | Built, no intent or retrieval stage yet |

### 1. Understanding the query

| File | What it does | Status |
| --- | --- | --- |
| `services/chat/preprocessing/preprocessing.service.ts`, `processors.ts` | Validates and cleans the text and returns a `CanonicalQuery`: original, normalized, tokens, semantic tokens. | Built |
| Intent classifier **(target)** | Local zero-shot model at `backend/models/intent` (`Xenova/nli-deberta-v3-xsmall`, ONNX, offline): small talk vs movie question. | Model downloaded; service to write (the old `neural-classifiers.service.ts` was deleted) |

Removed: the entity linker, filter parser, conversation resolver and query-understanding service (archived in `docs/bugs/archive/`). The answer model resolves references from history instead.

### 2. Retrieval

| File | What it does | Status |
| --- | --- | --- |
| `services/chat/retrieval/retrieval.service.ts` | Entity match → candidates (global semantic top 24 + per matched movie semantic top 32 + its first 4 chunks) → BM25 rerank (header + content; stop/reference words removed, plurals stemmed; matched movies boosted; per-movie cap) → top 8. Relevant if a movie matched or best semantic score ≥ 0.32. | Built (Step 2) |
| `repositories/catalog/movie-match.repository.ts` | Entity match over catalog titles + aliases: word-boundary match, optional leading article, roman numerals = digits; typo fallback (one ≥ 5-letter word, ≤ 2 edits); short/numeric titles need a cue; year picks the remake. Raw `pg_trgm` scores were too noisy on short questions. | Built (Step 2) |
| `repositories/rag/vector.repository.ts` | SQL the new service can reuse: `semanticSearch` (pgvector cosine), `keywordSearch` (`tsvector`), `exactEntitySearch` (chunks by movie title). `hybridSearch` serves the separate `/search` endpoint. | Built, currently unused by chat |
| `services/knowledge/embeddings/local-embedding.service.ts` | Local MiniLM-L6 embeddings (384-d) for queries and chunks. Its fingerprint (model + `CHUNK_FORMAT`) keeps old and new vectors apart. | Built |

Removed: `chat-retrieval.service.ts`, `retrievers.ts`, `retrieval-components.ts` (RRF fusion, cross-encoder rerank, relevance floor), archived in `docs/bugs/archive/retrieval/`. The cross-encoder (`local-reranker.service.ts`) is out of the design; BM25 reranks instead.

### 3. From evidence to answer

| File | What it does | Status |
| --- | --- | --- |
| `repositories/catalog/movie-facts.repository.ts` | Catalog facts per movie: release date, runtime, genres, language, country, budget, box office, and full credits (director, cast, writers, producers, composer, cinematographer, editor). | Built, unused until retrieval returns movies |
| `services/chat/prompt-assembly/prompt-assembly.service.ts` | Renders `<facts>`, `<related_movies>`, `<sources>` (chunks grouped by movie, ≤ 3,000 tokens) and history (≤ 1,500 tokens) into the user message; records the references. | Built |
| `services/chat/prompt-assembly/system-prompt.ts` | The one system prompt (below). | Built |
| `services/chat/generation/llm-generation.service.ts` | Sends the prompt to `sarvam-105b` with timeout, cancellation and token accounting. | Built; the Groq fallback is still wired and is out of the design |
| `services/chat/generation/grounding.service.ts` | Placeholder: drops unknown refs, removes a contradictory "couldn't find" prefix, rejects uncited numbers when evidence exists. | Placeholder until the grounding algorithm is chosen |
| `services/chat/postprocessing/` | Cleaner, unsafe-markup filter, `CitationMapper` (renumbers `[n]`, collapses repeats, returns cited sources). | Built |

### Enrichment (at indexing) — Step 1 done 2026-11-27

Entity matching is **not** a query-time linker. Each chunk is linked to its movie's metadata at ingestion, so the database search matches movies directly:

| Enrichment | Today |
| --- | --- |
| Genres from Wikipedia | **Built** (2026-11-30): `parseGenres` takes the defining sentence's genre terms ("epic crime film" → Epic, Crime) plus the older lead keywords; `backfill-genres.ts` updated 529 of 635 movies (56 Epic). `normalizeGenre` maps typed words (sci-fi, biopic, rom-com, plurals) onto those labels |
| Title + year + section in the keyword index (`search_vector`) | **Built** (migration `0017_chunk_search_vector_enrichment`): header weight A, content weight B; trigger also fires on metadata changes. Inception: 105/105 chunks match "inception" (was 51) |
| Title + year + section in the embedding | Built (`contextHeader`) |
| Original title and aliases | Missing: `movies.original_title` is null for all 635 movies |
| Year searchable per chunk (remakes) | **Built**: the year is in the header, now indexed |
| People (cast, crew) linked to chunk search | In `movie_people`, not linked to chunks |
| Fuzzy title match for typos | Trigram indexes exist (migration `0015`: `movies.title`, `movie_aliases.alias`, `people.name`), but raw `word_similarity` is too noisy on short questions ("the movie" → Bee Movie 0.60 > "inecption" → Inception 0.43). Step 2 matches titles exactly on word boundaries, then allows ≤ 2 edits on one word of ≥ 5 letters |
| Chunk → movie link | **Built**: all 34,916 READY chunks carry `movieId`, `movieTitle`, `movieYear`, `section`, `contextHeader` |
| Aliases | `movie_aliases` table exists but is empty (no source yet) |

### Indexing (offline)

| File | What it does | Status |
| --- | --- | --- |
| `services/knowledge/wikipedia/chunk-generator.service.ts` | ~700-character chunks per section with sentence overlap; reference lists and infobox image fields dropped; "Title (Year) — Section" header added before embedding. | Built |
| `services/knowledge/wikipedia/persistence.service.ts` | Saves the document and chunks with embeddings; skips unchanged Wikipedia revisions. | Built |
| `../scripts/rechunk.ts` | Rebuilds chunks and embeddings after a chunking change. | Built |
| `../scripts/retrieval-eval/cases.json` | Retrieval benchmark cases. The runner (`run.ts`, `pnpm eval:retrieval`) was removed with the old retrieval. | Cases kept; runner to rewrite |

## Final prompt

System prompt: [`backend/src/services/chat/prompt-assembly/system-prompt.ts`](../backend/src/services/chat/prompt-assembly/system-prompt.ts) · Rendering: [`prompt-assembly.service.ts`](../backend/src/services/chat/prompt-assembly/prompt-assembly.service.ts)

```
SYSTEM
You are MovieChat… answer only from the information provided.
- Use only <facts>, <related_movies>, <sources>; nothing from your own knowledge.
- End each fact sentence with its labels, e.g. "… Christopher Nolan [F1]."
- Resolve "it", "he", "that director", "the other one" from earlier messages.
- Not answerable → "I couldn't find that in the knowledge base."; partly → answer that part.
- Small talk → brief, no citations, offer movie help.
- Recommend only from <related_movies>/<sources>, only when asked.

USER
<facts>          [F1] Inception (2010); released …; directed by …; cast: …; music by … </facts>
<related_movies> [F2] … </related_movies>
<sources>
<movie title="Inception" year="2010">
  [1] (Plot) …
</movie>
</sources>
Question: …
```

## Status

| Target behaviour | Today |
| --- | --- |
| Intent model separates small talk from movie questions | Not built: model downloaded, no service |
| Chunks enriched with movie metadata | Built: chunk → movie link complete; title/year/section indexed (`0017`). Missing: original titles, aliases |
| Semantic search + entity match candidates | **Built** (Step 2): `retrieval.service.ts`, `movie-match.repository.ts` |
| BM25 rerank of the candidates | **Built** (Step 2): in-memory BM25 on header + content, matched movies boosted |
| Catalog facts with full credits in `<facts>` | **Built**: matched movies first, then the chunks' movies |
| Related movies from the database | Built (`MovieFactsRepository.related`); unused by chat |
| Filters / rankings / counts: Sarvam emits a whitelisted DB operation, post-processing runs it | **Built** (Step 3): `db-operation.ts` (schema, extract, render) + `catalog-query.repository.ts`; invalid ops ignored; comparisons scoped to matched movies |
| Correct money values in the catalog | **Fixed** (Step 3): `parseMoney` uses the `$` figure and keeps range units; 180 movies backfilled from stored infoboxes |
| Numbered, movie-grouped sources in the prompt | Built |
| Reference lists and image fields excluded from chunks | Built (0 References/Citations chunks indexed) |
| Only Sarvam + MiniLM + intent model in the chat path | Not yet: the Groq answer fallback is still wired |

## Known limits of this design

- **Follow-ups:** retrieval runs on the literal message, so "Who composed the music for it?" gets no entity match. The model still resolves "it" from history, but only from evidence that retrieval found.
- **Lists, filters, rankings, counts:** Sarvam decides a whitelisted DB operation in the same call ("under 90 minutes" → `{"op":"filter","where":{"runtime":{"lt":90}}}`); post-processing validates and runs it and renders the rows. The model never writes SQL and never supplies the titles or numbers.
- **Grounding scope:** only Sarvam's own text is checked; DB-rendered rows are correct by construction.
- **DB operations are for lists, rankings and counts only;** reasoning over a few movies ("which is longer?") uses the facts in the prompt.
