# Bug report 02: Unscoped retrieval after removing the linker (smoke 71%)

**Date:** 2026-11-27 · **Run:** `backend/evaluation-output/question-tests/2026-11-27T11-47-46-672Z/` · **Pipeline:** linker and resolver removed (see `docs/pipeline/message-response-cycle.md`)
**Result:** 67/94 (71.3%). **23 of the 27 failures are retrieval.** The rest: 3 generation, 1 data.

Evidence comes from running `ChatRetrievalService.retrieve` directly on the failing questions, plus the stored chunks and keyword index.

## Summary

| # | Root cause | Failures | Where |
|---|---|---|---|
| R1 | Search isn't scoped to the movie the question names | 10 | `chat-pipeline.service.ts` `NO_UNDERSTANDING`; `retrieval/retrievers.ts` |
| R2 | No catalog lookup for lists, filters and rankings | 9 | `retrieval/chat-retrieval.service.ts` (chunks only) |
| R3 | Follow-ups are searched with the raw question | 4 | `chat-pipeline.service.ts` → `ChatRetrievalService.retrieve(canonical, …)` |
| R4 | The keyword index can't see the movie title in most chunks | (feeds R1) | `prisma/migrations/0006_…/migration.sql` |
| R5 | Section intent and title year are ignored | (feeds R1) | `retrieval/retrieval-components.ts` |

---

## R1: Search isn't scoped to the named movie (10)

The pipeline passes an empty understanding (`NO_UNDERSTANDING`), so `retrievalFilter` has no `movieIds` and the **exact-entity retriever returns 0** on every question. pgvector and BM25 then search all ~600 movies, and the named movie's own sections lose to other movies' chunks.

| Question | Chunks returned (top 8) |
|---|---|
| What is Inception about? | Inception · *In popular culture*, Inception · *Critical response*, **Interstellar**, **Salt**, **PK**, **Interstellar** — no Lead or Plot |
| How does Inception end? | Inception · *Development*, Inception · *Critical response*, **Apocalypse Now** · *Alternative endings*, **Children of Men**, **Yogi Bear**… — no Plot or Ending |
| Compare 12 Angry Men and Contact | 12 Angry Men only — **no Contact chunk at all** |

The model then correctly replies "I couldn't find that". *(A6, D2, D3, D5, D7, D9, G5, K1, C6, R2)*

## R2: No catalog lookup (9)

Every question is answered from at most 8 text chunks. `CatalogRepository` (`repositories/catalog/catalog.repository.ts:55`) can filter by runtime, year, genre, language, director and actor, and sort, but **nothing in the chat path calls it**.

| Question | What came back |
|---|---|
| Movies under 90 minutes | Chunks that mention runtimes: *The Last Airbender* (103 min), *Jurassic Park* (127 min)… |
| Top 3 highest-grossing | *The Matrix*, *The Da Vinci Code*, *Oppenheimer* |
| English movies | *My Neighbor Totoro* (Japanese), *Life Is Beautiful* (Italian)… |
| Oldest movie you have | *My Neighbor Totoro* (1988) |

*(I4, I7, J3, J4, J5, J8, L2, R8, M2)*

## R3: Follow-ups searched with the raw question (4)

The model resolves "it", "the other one" from history, but retrieval runs **before** the model, on the literal text.

| Conversation | Searched for | Got |
|---|---|---|
| Tell me about Inception / Thanks! / Who composed the music for it? | "Who composed the music for it?" | *The Thing*, *Beowulf*, *Troy*, *Toy Story* · Music |
| Tell me about Inception / Tell me about Interstellar / Who directed the other one? | "Who directed the other one?" | *Batman Returns* |

*(M4, M14, M15, M16)*

## R4: The keyword index doesn't know which movie a chunk belongs to

- `search_vector = to_tsvector('english', content)`: content only.
- Only **51 of Inception's 105 chunks** contain the word "Inception". Plot chunks start "Dom Cobb and Arthur are extractors…" and never name the film.
- So BM25 for "How does Inception end?" can't reach Inception's Plot or Ending chunks.
- Embeddings do get a context header (`persistence.service.ts`, `embeddingText(contextHeader, content)`), but with MiniLM the title is a weak signal against topical words like "end" or "music".

## R5: Section intent and title year are ignored

- **No question type → section mapping.** "Where is Inception set?" never retrieves its 11 *Locations and sets* chunks; "themes" never retrieves *Reality and dreams* or *Dreams and cinema*.
- **The year in a title isn't used.** "A Star Is Born (1954)" retrieves 2018-film chunks (seen in the previous run).
- **Fewer than 8 chunks** often come back (6 for "What is Inception about?"), so the budget isn't even filled with the named movie.

---

## Fix directions (for the retrieval redesign)

1. **Scope by movie (R1, R4):** resolve movie names in the question to IDs (as metadata or an LLM tool call, not a hard gate) and *boost* those movies' chunks while still merging an unscoped search. Add the movie title to `search_vector`.
2. **Catalog path (R2):** route list, filter, rank and count questions to `CatalogRepository` with `<`/`>` operators and pass the rows to the prompt as facts.
3. **Standalone search query (R3):** rewrite follow-ups into a standalone question (small model, using recent turns) before retrieval, or let the answer model call search itself.
4. **Section and year (R5):** boost sections matching the question type (setting, themes, music, plot/ending, reception) and filter remakes by the `(YEAR)` in the title.

## Not retrieval (4)

- **Data:** original title never ingested (`movies.original_title` is null for all 635 movies). *(A7)*
- **Generation:** an over-cautious partial answer on "profitable" *(F4)*; a citation placed at the start of a sentence *(F8)*; the right chunk, but not the expected locations *(E1)*.
