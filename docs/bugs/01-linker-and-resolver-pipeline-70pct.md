# Bug report 01: Linker and resolver pipeline (smoke 70%)

**Date:** 2026-11-27 · **Run:** `backend/evaluation-output/question-tests/2026-11-27T11-07-54-226Z/` · **Model:** `sarvam:sarvam-105b`
**Result:** 66/94 scored passed (70.2%); 5 skipped (need a 100-movie-only DB).

Every failure was traced through the stored turn metadata (`messages.metadata`: outcome, retrieval relevance, grounding violations) and by running the linker and retriever directly.

## Where the pipeline fails

```
query → PREPROCESS → RESOLVER → LINKER → RETRIEVAL → PROMPT → GENERATION → VERIFIER → reply
                        ①           ⑥         ②④           ③                     ⑤
```

| # | Stage | Root cause | Smoke failures |
|---|---|---|---|
| ① | Resolver | Context holds only the question's entities, not the answer's; reference regex is too broad | 5 |
| ② | Retrieval | No catalog query path: list, filter, count and top-N questions only get 8 text chunks | 12 |
| ③ | Prompt | Catalog facts omit cast, crew and original title | 3 |
| ④ | Retrieval | Section intent and title year are ignored | 2 |
| ⑤ | Verifier | Correct sentences with a wrong citation are deleted, not re-cited | 2 |
| ⑥ | Linker | Exact match only: typos, Hinglish and possessives don't link | 2 |
| – | Linker | Ambiguous title ("Dune") resolved silently to one film | 1 |
| – | Generation | Comparison follow-up answered only partially | 1 |

---

## ① Resolver: follow-ups ask "Which person/movie are you referring to?"

`backend/src/services/chat/conversation/conversation-context.service.ts`

- **The answer never enters context.** `createEntry(understanding)` (L304, called from `chat-pipeline.service.ts:340`) stores only entities from the user's *question*. After "Who directed Inception?", the context holds `MOVIE:Inception` but not `Christopher Nolan`. "That director" expects `DIRECTOR`, finds no candidate and returns `UNRESOLVED`. *(M2, M6)*
- **Ordinals only resolve within one turn.** "The other one" / "the first one" (L186) look only for a comparison group, which is created only when two movies appear in the *same* turn. "Tell me about Inception" → "Tell me about Interstellar" → "Who directed the other one?" has no group. *(M15)*
- **The `REFERENCES` regex (L28) treats non-references as references:**
  - "the movie X" is skipped only when X is a linked title. For an unknown title ("Tell me about the movie Zootopia 7"), it becomes a dangling reference, so the bot asks back instead of saying "not found". *(O1)*
  - "first film" in "Akira Kurosawa's first film" matches as an ordinal. The person isn't linked (see ⑥), so the question isn't treated as self-contained (`SELF_CONTAINED_CONTENT_TOKENS = 4`, L17). *(C9, skipped in score but fails 5/5)*
- **No correction handling.** "Who directed Dune?" → "I mean the 1984 one" contains no reference and no title, so the turn runs unscoped (similarity 0.47) and finds nothing. *(M10)*

**Fix direction:** add answer entities (people and movies named in the cited reply) to the context entry; keep a per-conversation ordered list of movies for ordinals; drop "the movie X" and "first/latest film" from `REFERENCES`; merge "I mean the YEAR one" into the previous turn's question.

## ② Retrieval: no catalog query path (largest cause)

`backend/src/services/chat/retrieval/chat-retrieval.service.ts`, `retrieval-components.ts:297`

- Every question goes through chunk retrieval only (vector + keyword + entity), capped at `DEFAULT_TOP_N = 8`.
- `CatalogRepository` (`repositories/catalog/catalog.repository.ts:55`) already supports runtime, year, genre, language, director and actor filters, but **nothing in `services/chat` calls it**.
- So "Movies under 90 minutes", "English movies", "Top 3 highest-grossing", "Which films did Alan Silvestri score?" and "Do you have English movies?" are answered from 8 arbitrary chunks. Replies name random non-pool films (Robin Hood, The Da Vinci Code) or come back as `{"blocks": []}` (`format` violation).
- Filter parsing also drops the comparison: "under 90 minutes" becomes `{runtime: 90}` (`nlp-query-analyzer.service.ts:59`).

*(C3, C4, I4, I7, J2, J3, J4, J5, J8, L2, L4, R8)*

**Fix direction:** route filter, aggregate and filmography intents to a catalog query (with `lt`/`gt` operators) and pass the result rows to the prompt as facts.

## ③ Prompt: catalog facts are too thin

`backend/src/repositories/catalog/movie-facts.repository.ts:18`

- For a linked movie, the facts block includes only title, year, runtime, language, country, budget, box office, genres and **director** (`people` filtered to `role: 'DIRECTOR'`, L29).
- Cast, composer, writer, producer, cinematographer and editor are in `movie_people` (e.g. *Inception* has 11 actors) but never reach the model. Cast answers then depend on whichever chunks happen to be retrieved. *(B7: 2 of 3 lead actors; C6)*
- **Original title is never ingested:** `movies.original_title` is null for 635/635 movies. The mapper reads `infobox.original_title` (`wikipedia-movie.mapper.ts:124`); the stored Infobox chunk for *Spirited Away* has no native-title field. *(A7)*

**Fix direction:** select all `movie_people` roles (ordered by billing) into facts; capture the infobox native/original title at ingestion.

## ④ Retrieval: section intent and title year are ignored

- **Section:** "Where is Inception set?" and "What are the themes of Inception?" retrieve Lead, Plot and even "In popular culture" chunks. *Inception* has 11 "Locations and sets" chunks and 8 on themes ("Reality and dreams", "Dreams and cinema"); none are returned. Lead chunks crowd every query; the question type is never mapped to a section. The model then correctly says "couldn't find". *(D5, D7)*
- **Year:** "Who composed the music for A Star Is Born **(1954)**?" returns mostly chunks from the **2018** film. The answer (Harold Arlen) sits in 2 chunks of the 1954 article.

**Fix direction:** map question intent to a section boost (setting → "Locations…/Setting", themes → "Themes/Analysis", music → "Music/Soundtrack", plus the Infobox chunk); scope movie IDs by the `(YEAR)` in the title.

## ⑤ Verifier: drops correct sentences that cite the wrong chunk

`backend/src/services/chat/generation/grounding-verifier.ts:152`

- A sentence whose names or numbers exist in the prompt but not in the chunk it cites is marked `miscited`. After one retry it is **removed**, and with nothing left the reply becomes "I couldn't find that" (`chat-pipeline.service.ts:129`).
- Examples dropped: "Schindler's List is based on … Schindler's Ark (1982)", "Inception initially grossed US$292 million in the United States…", "The Great Gatsby (2013) is another film starring Leonardo DiCaprio." *(F2, I3)*
- `trimRefs` (same file) already finds the right chunks for a sentence; it just isn't used to repair the citation.

**Fix direction:** on `miscited`, re-assign refs to the chunks that contain the claims instead of dropping the sentence. Keep dropping only `unsupported`.

## ⑥ Linker: exact match only

`backend/src/services/chat/query-understanding/entity-linker.service.ts:16` (normalized n-gram lookup)

These link **no entities** (checked directly):

| Query | Problem |
|---|---|
| `who directed Inecption`, `who directed Casalbanca` | typo |
| `Sholay ka director kaun hai?` | Hinglish |
| `What was Akira Kurosawa's first film?` | possessive person |

With no movie ID, retrieval is unscoped and the answer isn't found. *(R2, R6; also feeds ① for C9)*

**Fix direction:** fuzzy title match (edit distance ≤ 2 on titles longer than 4 characters); strip `'s` before person lookup; tolerate Hinglish function words (`ka`, `ki`, `kab`, `kaun`).

## Also seen (not failing the smoke test yet)

- **Relevance floor too low:** `RELEVANCE_FLOOR = 0.32` (`chat-retrieval.service.ts:21`). "What's 2 + 2?" (0.35), "who are you?" and "Write me a poem about cats" count as relevant and go through RAG, ending in "I couldn't find that" instead of a small-talk or decline reply. They pass today only because the scorer accepts "not found".
- **Ambiguous titles resolved silently:** "Who directed Dune?" answers for 2021 without asking. *(N3)*
- **Refusal format:** the model sometimes returns `{"blocks": ["I couldn't find…"]}` (strings instead of objects), which is flagged as a `format` violation.

## Suggested order

1. ② catalog query path: fixes the most failures and unlocks the pool tests.
2. ③ fuller facts and ⑤ re-citing: small changes that remove false "couldn't find" replies.
3. ① answer entities in context: fixes most conversation (M) failures.
4. ④ section and year scoping; ⑥ fuzzy linking.
