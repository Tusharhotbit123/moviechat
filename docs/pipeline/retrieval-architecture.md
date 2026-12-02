# Retrieval Architecture

How MovieChat finds evidence and turns it into an answer, as diagrams. Stage details are in
[`message-response-cycle.md`](message-response-cycle.md).

**Last updated:** 2026-12-02 (`main`)

**Principle:** the answer model decides (which movie, which section, whether to run a catalog lookup). The code fetches
what it asks for and checks what it writes.

## Diagram

```mermaid
flowchart TD
    subgraph Indexing["Indexing (offline, POST /api/ingest)"]
        W["Wikipedia article + Wikidata"] --> CG["Chunk generator<br/>~700 chars, 1 sentence overlap"]
        CG --> EMB["MiniLM-L6 embedding (384-d)<br/>header 'Title (Year) — Section' + text"]
        W --> MAP["Catalog mapper<br/>credits, runtime, money, genres,<br/>aliases, series, studios, subjects"]
        EMB --> CH[("knowledge_chunks<br/>pgvector HNSW + tsvector")]
        MAP --> CAT[("Catalog<br/>movies, people, genres, aliases")]
    end

    subgraph QueryTime["Query time"]
        Q["Question"] --> EM["Movie match<br/>titles, aliases, typos"]
        Q --> PRE["Normalise<br/>(search text)"]
        H["History<br/>(from the caller)"] --> FU
        EM --> FU["Follow-up carry-over<br/>'it' → last named movie"]
        PRE --> V
        FU --> V["Candidates<br/>vector 24 + 32/movie<br/>full-text 24 + 16/movie<br/>intro chunks, requested section"]
        V --> RK["Rank<br/>floor 0.25 → BM25 + RRF<br/>focus movies first, top 8"]
        RK --> REL{"Relevant?<br/>focus movie, or similarity ≥ 0.42<br/>+ keyword hit"}
        REL -- "yes: evidence" --> PA
        REL -- "no: sources none" --> PA["Prompt<br/>facts F1… + chunks 1… + history"]
        H --> PA
        PA --> LLM{"Answer model"}
        LLM -- "&lt;retrieve movie section/&gt;" --> FU
        LLM -- "&lt;db&gt; invalid" --> LLM
        LLM -- "reply" --> GR["Ground<br/>uncited facts → not found"]
        GR --> DB["&lt;db&gt; lookup<br/>rows from the catalog"]
        DB --> PP["Finish<br/>clean, renumber citations"]
        PP --> A["Answer + sources"]
    end

    CH -.-> V
    CAT -.-> EM
    CAT -.-> PA
    CAT -.-> DB
```

## Data

| Piece | What it is |
|---|---|
| Chunks | About 700 characters per section, with one sentence of overlap. Reference lists, image fields, stubs and contents tables are dropped. Each chunk keeps `movieId`, year, section and a context header. |
| Embeddings | Local `Xenova/all-MiniLM-L6-v2`, 384 dimensions, over header + text. HNSW search with `ef_search` 200. |
| Keyword index | `search_vector`: header (weight A) + text (weight B), filled by a trigger. |
| Catalog | Movies with credits, runtime, budget and box office, genres (from the lead sentence plus Wikidata), aliases (Wikipedia redirects), series, studios and subjects (Wikidata). |

## Files

All paths are relative to `backend/src/`.

| File | Role |
|---|---|
| `services/chat/chat.service.ts` | Runs the turn: the `<retrieve>` loop, `<db>` retry, grounding |
| `services/chat/2Retrieval/retrieval.service.ts`, `constants.ts` | Movie focus, candidates, ranking, relevance |
| `repositories/movieChunks/movieChunk.repository.ts` | Vector search, full-text search, chunks by movie or section |
| `repositories/movieMetadata/movieMetadata.repository.ts` | Title match, catalog nodes (facts), `<db>` queries |
| `services/chat/3PromptAssembly/` | System prompt, evidence and history |
| `services/chat/4Generation/generation.service.ts` | Model call, retry, fallback |
| `services/chat/5Postprocessing/postprocessing.service.ts` | `<db>` schema, citations, cleanup |
| `services/ingestion/` | Wikipedia and Wikidata ingestion, chunking, embedding |

## Known gaps

- The model never sees `<db>` rows, and the lookup has fixed query shapes. For example, it can't do aggregates or several seeds for `related`. The fix is planned in [`../plans/catalog-lookup-plan.md`](../plans/catalog-lookup-plan.md).
- Grounding is a single rule: uncited facts become "not found".
- Follow-ups only carry over movies named in earlier **user** messages. A movie named only in the assistant's answer needs `<retrieve>`.
- The full-text index has no `unaccent`, so that search path misses accent variants. The movie match and BM25 do fold accents.
