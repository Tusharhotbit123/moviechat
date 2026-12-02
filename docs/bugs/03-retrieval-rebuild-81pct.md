# Bug report 03: After the retrieval rebuild (smoke 81%)

**Date:** 2026-11-27 · **Run:** `backend/evaluation-output/question-tests/2026-11-27T12-57-02-075Z/` · **Model:** `sarvam:sarvam-105b`
**Pipeline:** after Steps 1–3 (entity match + semantic → BM25, DB facts, DB lookups). See `docs/pipeline/message-response-cycle.md`.
**Result:** 76/94 (80.9%). 18 failures, each traced through the stored turn metadata (`matchedMovies`, `retrievedChunks`, `dbOperation`, `groundingRule`, cited sources).

## Summary

| # | Root cause | Where | Failures |
|---|---|---|---|
| B1 | Follow-ups are searched with the literal message | `retrieval.service.ts:136` | 7 |
| B2 | **New:** the typo fallback matches person names to movie titles | `movie-match.repository.ts:55` | 2 |
| B3 | The catalog has no "Epic" genre, and the model drops criteria it can't express | data + `db-operation.ts` | 4 · **fixed** (2026-11-30) |
| B4 | The model answers instead of declaring a DB lookup | `system-prompt.ts:19` (rule 10) | 2 |
| B5 | "Where is it set?" retrieves filming locations, not the story setting | BM25 / section wording | 1 · **accepted, won't fix** (2026-11-30) |
| B6 | Test or scorer judgement, not a pipeline bug | test cases | 2 · **fixed** (2026-11-30) |

---

## B1: Follow-ups are searched with the literal message (7)

**Why:** retrieval (`RetrievalService.retrieve`, `retrieval.service.ts:136`) sees only the current message. Entity match finds no movie in "Who directed it?", so semantic search runs on the bare words. The model resolves "it" from history, but only from the evidence retrieval found, which is about the wrong movie. This is the known limit of having no query rewrite.

| Conversation | Matched | Retrieved / cited |
|---|---|---|
| Tell me about Inception / **Who directed it?** | none | *It* (2017) → "It was directed by Andy Muschietti" |
| Inception / Interstellar / **Who directed the other one?** | none | *The Other Guys* · Lead |
| Who directed Inception? / **What else has that director made?** | none | *The Wolfman* · Development |
| Who stars in Inception? / **What else has that actor been in?** | none | nothing useful → "couldn't find" |
| Who directed Dune? / **I mean the 1984 one** | none | *The Thing* · Critical reception |
| How much did Inception make? / **Was that more than its budget?** | none | *Pearl Harbor*, *Rashomon* chunks; budget never compared |
| **Who directed it?** (single turn) | none | *It* · Production |

Reference words ("it", "other") are already stop words for BM25, but the **semantic** search still embeds them, and MiniLM puts "it" next to chunks headed "It (2017)".

**Fix direction (no extra model):** also run entity match on the last few history messages (user and assistant) and add those movies as candidates, behind the current message's matches. For "I mean the 1984 one", the year then picks *Dune* (1984) from the remakes matched in history.

## B2: Typo fallback matches person names (2), new in Step 2

**Why:** when nothing matches exactly, `matchMovies` retries allowing one word of ≥ 5 letters to be up to 2 edits off (`movie-match.repository.ts:55`, fallback at `:115`). Person names in the question are close enough to short titles:

| Question | False matches |
|---|---|
| Which 2010 film did Christopher **Nolan** direct starring Leonardo **DiCaprio**? | *Mulan* (nolan→mulan, 2 edits), *Sicario* (dicaprio→sicario, 2 edits) |
| That 2010 science fiction movie by Christopher **Nolan** | *Mulan* |

Those movies are then boosted, crowd out the evidence, and the model answers "couldn't find" (the correct answer is *Inception*). These questions describe a movie instead of naming it, so they should have used a DB lookup (`filter` year 2010 + director + actor); see B4.

**Fix direction:** skip the typo fallback for words that belong to a person name in the catalog (`people.name`), and allow 2 edits only for words of ≥ 8 letters (1 edit for 5–7 letters).

## B3: No "Epic" genre; the model drops criteria it can't express (4) — fixed

**Fix (2026-11-30):** genres now come from Wikipedia only (`parseGenres`, `wikipedia-movie.mapper.ts`): the genre terms in the lead's defining sentence ("Heat is a 1995 American epic crime film" → Epic, Crime), followed by the older lead-keyword genres (kept: a movie can have several genres). `scripts/backfill-genres.ts` re-derived 529 of 635 movies from stored lead text; 56 movies are now Epic. Query side, `normalizeGenre` (`catalog-query.repository.ts`) maps typed words onto Wikipedia labels ("sci-fi" → science fiction, "biopic" → biographical, "rom-com" → romantic comedy, plurals). Negation ("aren't epic") is still not supported.


**Why:** the catalog's genres (`genres` table: Action, Adventure, Animation, Biographical, Comedy, Crime, Documentary, Drama, Fantasy, Historical, Horror, Musical, Mystery, Romance, Science fiction, Thriller, War, Western) have **no "Epic"**, while the test ground truth uses Wikipedia's "epic" label. Rather than declare a lookup that returns nothing, the model leaves the genre out, so the results are too broad.

| Question | What happened |
|---|---|
| epic movies from the 1950s | `filter` with only the 1950s year range → 8 movies of any genre (*Singin' in the Rain*, *Rear Window*…) |
| epic movies by Akira Kurosawa | `filmography` director only → *Rashomon* + *Seven Samurai* (only *Seven Samurai* is epic) |
| Recommend a good epic movie | No lookup; recommended related fantasy titles (*Snow White and the Huntsman*…) |
| Movies that aren't epic | Negation isn't in the lookup schema (no `NOT`); "couldn't find" |

**Fix direction:** the data needs the genre. Ingest genres from the infobox or lead ("epic historical drama"), not just the current genre list. Separately, decide whether the schema should support "not" (`excludeGenre`).

## B4: The model answers instead of declaring a lookup (2)

**Why:** prompt rule 10 (`system-prompt.ts:19`) asks Sarvam to emit `<db>{…}</db>` for list questions, but it doesn't always comply. With no lookup and no relevant chunks, it says "couldn't find".

| Question | Metadata |
|---|---|
| Which films did Alan Silvestri score? | no `dbOperation`; 8 unrelated chunks; "couldn't find" (in an earlier run the same question **did** emit the lookup and passed, so this is non-deterministic) |
| Do you have English movies? | no `dbOperation`; "couldn't find" |

B2's two "describe the movie" questions are the same failure: they needed a `filter` lookup.

**Fix direction:** add few-shot examples for "Do you have …" (→ `count`) and "Which 2010 film did X direct starring Y" (→ `filter`); consider the intent model (planned) to flag list questions so the prompt can require a lookup.

## B5: "Where is it set?" retrieves filming locations (1) — accepted, won't fix

**Decision (2026-11-30):** acceptable for a proof of concept; "set" reasonably reads as filming sets, and a user who wants the story setting can ask more specifically ("where does the story take place?"). Not pursued.


**Why:** for "Where is Inception set?", entity match and retrieval work (Inception matched, 8 chunks), but BM25 ranks *Locations and sets* chunks first: "set" matches "sets" after plural stemming. Those chunks describe filming locations; the story setting (Los Angeles, Paris, the dream levels) is in *Plot*. The model correctly finds no story setting and says "couldn't find".

**Fix direction:** treat "set" / "setting" as a plot question: map it to the *Plot* section, or don't stem "sets" when it matches a section header.

## B6: Test or scorer judgement (2) — fixed

**Fix (2026-11-30):** the runner accepts "nobody / not any / no actors…" for an expected "none"; the four O3 "future release" cases now expect `grounded_or_not_found` (Wikipedia mentions planned sequels; invented dates still fail). Also fixed a scorer bug found while checking B3: a short pool title inside a longer one ("Seven" in "Seven Samurai") was counted as an extra movie.

Re-measured after B3 + B6: **79/94 (84.0%)**, run `2026-11-29T18-33-55-362Z` (rescored).


| Case | Reply | Why it fails |
|---|---|---|
| Which actors are in both 12 Angry Men and Contact? | "…does not list any actors who appear in both" | Correct; the scorer wants the literal word "none" |
| When does Avatar 5 come out? | "Two more sequels are scheduled for 2029 and 2031…" | Grounded and arguably right; the test expects "not found" |

**Fix direction:** accept "no / not any" for `answers: ["none"]` in the runner; review the Avatar case's expectation.

## Also seen

- `not-found-prefix-removed` (grounding rule 2) fired 3 times (Dune 1984, Avatar 5, 12 Angry Men): the model still writes "I couldn't find that…" before a partial answer despite rule 4.

## Suggested order

1. **B1** history entity match: the biggest group (7), no new model.
2. **B2** typo guard: small, and it fixes a regression.
3. **B4** few-shot examples for lookups.
4. **B3** genre enrichment at ingestion (data work).
5. **B5**, **B6**: small tweaks.
