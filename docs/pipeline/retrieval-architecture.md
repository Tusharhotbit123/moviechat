# Retrieval Architecture

How MovieChat finds evidence and turns it into an answer, **as the code stands** at commit `66fb3183` (2026-11-30, branch `refactor/simplify-chat-pipeline`). For the full request lifecycle (HTTP, SSE, persistence) and the service-by-service order, see [`message-response-cycle.md`](message-response-cycle.md); for the open issues, see [`bugs/`](../bugs/README.md).

**Principle: the LLM decides, everything else assists and verifies.** Sarvam is the only decision layer: what was asked, what "it" refers to, whether it needs another movie's information, whether a catalog lookup is needed and which one, and how to answer. Retrieval, the database, grounding and post-processing are deterministic helpers that never trust the model blindly: requested movies are validated against the catalog, lookups go through a whitelist, list rows come only from the database, and grounding checks the model's own text.

**Current result:** smoke set 88/92 (95.7%) with Sarvam reasoning `low`. Latency per turn p50 6.1 s, p95 28 s.

## Diagram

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

## Stages

| # | Stage | Code | What it does |
|---|---|---|---|
| 1 | Preprocess | `services/chat/preprocessing/` | Normalizes and tokenizes the **current message only**. The normalized text feeds embedding and BM25. |
| 2 | Entity match | `repositories/catalog/movie-match.repository.ts` | Finds catalog movies named in the message (titles + aliases, cached 5 min). Exact word-boundary match (leading "the/a/an" optional, roman numerals = digits); if nothing matches, one word of ≥ 5 letters may be off by 1 edit (2 for ≥ 8 letters), but never a word of a person's name ("Nolan" is not "Mulan"). Short or numeric titles ("It", "Up", "1917") need a capital mid-sentence or a "movie/film" cue. A year in the message picks the remake. Max 3 movies. |
| 3 | Candidates | `services/chat/retrieval/retrieval.service.ts` | Global semantic top 24 (pgvector, MiniLM) plus, for each matched movie, its semantic top 32 and its first 4 chunks (infobox, lead). Movies the model requested via `<retrieve>` go first. |
| 4 | BM25 rerank | same | In-memory BM25 (k1 1.2, b 0.75) over the candidates, on each chunk's header + content. Stop words and reference words ("it", "other", "that") are removed and plurals stemmed. Matched movies' chunks rank ahead (boost, never filter); ties go to the semantic score. Top 8, each matched movie capped at ⌈8/n⌉ so comparisons get both. Relevant if a movie matched or the best semantic score ≥ 0.32. |
| 5 | DB facts | `repositories/catalog/movie-facts.repository.ts` | One fact line per movie, for the matched movies first, then the chunks' movies (max 3): release date, director, cast (≤ 15), writers, producers, composer, cinematographer, editor, runtime, genres, language, country, budget, box office. Plus 6 related movies (shared director or genres) for the first. |
| 6 | Prompt | `services/chat/prompt-assembly/` | One system prompt (11 rules: grounding, citations, references from history, not-found, small talk, recommendations, catalog lookups, follow-ups). User message: `<facts>`, `<related_movies>`, `<sources>` (chunks grouped by movie, ≤ 3,000 tokens), then the question. History: the last 12 messages, each ≤ 1,200 characters, ≤ 1,500 tokens in total. |
| 7 | Generate | `services/chat/generation/llm-generation.service.ts` | `sarvam-105b`, temperature 0, reasoning `low` (`SARVAM_REASONING_EFFORT`), reply budget `ANSWER_MAX_TOKENS=8000` (reasoning tokens count against it). Falls back to `groq:openai/gpt-oss-120b` if Sarvam fails. |
| 7a | Follow-up retrieval | `generation/retrieve-request.ts`, `chat-pipeline.service.ts` | If the model replies `<retrieve movie="Inception" year="2010"/>`, the title is validated against the catalog (`MovieMatchRepository.byTitle`), that movie is retrieved (stages 3–6) and the model is called once more. Skipped if the movie was already matched. |
| 8 | Grounding | `generation/grounding.service.ts` | **Placeholder**, one rule: when evidence was supplied, a reply that states a number or quoted title but cites none of the supplied labels becomes "I couldn't find that in the knowledge base." Everything else passes. |
| 9 | DB lookup | `postprocessing/db-operation.ts`, `repositories/catalog/catalog-query.repository.ts` | If the model appends `<db>{…}</db>` (list, filter, ranking, count, filmography, related), it is validated against a whitelist (zod): `op` filter / top / count / filmography / related; `where` year, runtime (number or lt/lte/gt/gte), genre, language, country, director, actor, composer, writer; `sort` year / runtime / box_office / title; `limit` ≤ 20; `exclude` titles. Genre words are mapped onto Wikipedia labels ("sci-fi" → science fiction, "biopic" → biographical, plurals). The query runs on Postgres; rows are rendered as "- Title (Year)[, runtime or box office]" after the model's lead-in. With ≥ 2 matched movies, top/filter/count rank only those. Invalid lookups are ignored. |
| 10 | Post-processing | `postprocessing/response-components.ts` | `CitationNormalizer` maps citation variants (`[S1]`, `[Source 2]`, `[1, 2]`) onto prompt labels and strips any stray tag (`</facts>`, `</answer>`, `<retrieve …/>`). Cleaner, unsafe-markup filter, `CitationMapper` (renumbers citations, drops unknown ones, returns cited sources plus DB rows). |

## Indexing and catalog data

| Piece | State |
|---|---|
| Chunks | ~700 characters per section with sentence overlap; reference lists and infobox image fields dropped; every chunk carries `movieId`, title, year, section and a context header (34,916/34,916 READY chunks). |
| Embeddings | MiniLM-L6 (384-d), local, header + content. |
| Keyword index | `search_vector` = header (weight A) + content (weight B), migration `0017`. Used by the `/search` endpoint; chat reranks with in-memory BM25. |
| Genres | From Wikipedia only (`parseGenres`): the genre terms in the lead's defining sentence ("Heat is a 1995 American **epic crime** film" → Epic, Crime), then genre keywords from the rest of the lead. Backfilled for 529 of 635 movies (`scripts/backfill-genres.ts`). |
| Money | `parseMoney` uses the first US-dollar figure and keeps range units (`$356–400 million` → $356 million; won/euro/rupee-only → none). Backfilled for 180 movies (`scripts/backfill-money.ts`). |
| Trigram indexes | On titles, aliases and people (migration `0015`); not used by entity match, which runs in memory. |
| Missing | Original titles (`movies.original_title` empty), aliases (`movie_aliases` empty). |

## Models

| Model | Job |
|---|---|
| `sarvam-105b` | Answers and all decisions (reasoning `low`) |
| `Xenova/all-MiniLM-L6-v2` (local) | Embeddings for semantic search |
| `groq:openai/gpt-oss-120b` | Fallback when Sarvam fails. Still wired; not part of the target design |

Not used in chat: the intent model (`backend/models/intent`, kept for small talk vs movie questions but not wired), the planner model, the cross-encoder reranker, the emotion model.

## Files

All paths relative to `backend/src/`.

| File | Role |
|---|---|
| `services/chat/chat-pipeline.service.ts` | Runs the stages; follow-up second pass; DB lookup wiring |
| `services/chat/retrieval/retrieval.service.ts` | Candidates + BM25 rerank |
| `repositories/catalog/movie-match.repository.ts` | Entity match, `byTitle` |
| `repositories/catalog/movie-facts.repository.ts` | Fact lines, related movies |
| `repositories/catalog/catalog-query.repository.ts` | Runs DB lookups, genre synonyms |
| `repositories/rag/vector.repository.ts` | `semanticSearch`, `exactEntitySearch` (first chunks) |
| `services/chat/prompt-assembly/system-prompt.ts` | The system prompt |
| `services/chat/prompt-assembly/prompt-assembly.service.ts` | User message and history |
| `services/chat/generation/llm-generation.service.ts` | Model call, fallback, token budget |
| `services/chat/generation/retrieve-request.ts` | Parses `<retrieve>` |
| `services/chat/generation/grounding.service.ts` | Placeholder grounding |
| `services/chat/postprocessing/db-operation.ts` | Lookup schema, extract, render |
| `services/chat/postprocessing/response-components.ts` | Citation normalizer and mapper, cleaners |
| `services/knowledge/wikipedia/wikipedia-movie.mapper.ts` | `parseGenres`, `parseMoney`, catalog mapping |

## Known gaps

- **Retrieval doesn't use the chat history** (design problem, to be handled separately). The first search runs on the literal message; for "Who directed it?" it can retrieve the movie *It*. The model compensates with `<retrieve>`, which costs a second call and isn't always used (3 of 11 smoke follow-ups still fail).
- **Grounding is a placeholder** until the real algorithm is chosen.
- **Latency** with reasoning on: p50 6.1 s, p95 28 s (reasoning off: 0.5 s / 1.8 s).
- **Not supported:** negation in lookups ("movies that aren't epic").
- **Data:** no original titles or aliases.
- **Intent model** not wired; small talk is handled by the prompt.
