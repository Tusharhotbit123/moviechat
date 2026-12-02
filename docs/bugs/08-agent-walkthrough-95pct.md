# Bug report 08: Agent walk-through of 100 cases

**Date:** 2026-12-02 · **Commit:** `dd2ee293` · **Run:** retrieval + prompt assembly only, no LLM call

**Score:** 95/100 by agent judgment. **Not a live smoke score:** the live run against the answer model is still to do.

## Method

100 cases: the 92 in `docs/testing/test-cases/smoke.jsonl` plus 8 multi-part scenarios from `backend/smoke/scenarios.json` (comparison, mixed intent, LOTR, constrained recommendation, grounding trap, topic switch, recommendation follow-up, imaginary movie). Each turn ran through `QueryNormalizer` → `RetrievalService.retrieve` → `ChatService.buildPrompt`. Earlier assistant turns in history were stand-ins (`(I answered about Inception (2010))`). Claude then read each final prompt as the answer model would and judged whether it could answer correctly from the evidence, or with an operation the system supports (`<db>`, `<retrieve>`).

Automatic check: for the 51 cases with expected answer strings, the expected answer appears literally in the evidence in 45. Of the other 6:
- D9 and G5 have the answer in other words ("comic book" adaptation; "nominated for … Best Picture" in the Lead).
- F4 and M13 need arithmetic: budget $160M vs. gross $839M are both present.
- J8 and L4 need `<db>`.

| Result | Cases |
|---|---|
| Answerable from the evidence | 75 |
| Answerable with an operation (`<db>` 19, `<retrieve>` 1) | 20 |
| At risk: answerable, but the evidence is unrelated and could mislead a weaker model | 4 (M14, O1, O4, X-unknown-movie) |
| Fail | 1 (X-franchise-alias) |

Retrieval facts across the run:
- A movie was matched in 72/100 cases.
- Retrieval was marked relevant in 98/100.
- Median evidence size was about 2,450 tokens (max about 3,000), with 7.6 catalog fact lines per prompt on average.

## W1: Title variants and franchises aren't in the catalog

- **"List the LOTR movies in release order"** matches nothing. The three Lord of the Rings films have no aliases and an empty `collection`, and `<db>` has no franchise filter, so no reply can be right.
- **"Who directed Godfather 2?"** matched *The Godfather* (1972), not *Part II*. The title tokens are "the godfather part 2", so "godfather 2" misses "part". It passed only because *Part II* was in the related-movies lines with the same director.

Fix: add common aliases ("LOTR", "Godfather 2"…) and fill `movies.collection` at ingestion; add `collection` to the `<db>` `where` fields. Short aliases also need the word after them to count as a cue ("lotr movies"), not only the word before.

## W2: Retrieval is marked relevant for almost everything

98/100 prompts were marked relevant. The only exceptions were "hi" and a "why did you choose that?" follow-up. Off-topic and unknown questions therefore get a full prompt of unrelated evidence:
- "Tell me about the movie Zootopia 7" got *The Jungle Book*, *Furious 7* and *Zookeeper* box office chunks.
- "Who is in Breaking Bad?" (a TV series) got *Bad Boys II* and *Transformers* facts.
- "What's the weather today?" got *Weathering with You* plot.
- "Tell me about The Completely Imaginary Movie of 2099" got *Titanic*, *Pride & Prejudice* and others.
- "Who directed it?" with no history got director chunks for *John Wick*, *The Martian* and *Iron Man 3*. There is also no prompt rule telling the model to ask which movie is meant.

Cause: `relevant = focusMovies.length > 0 || topSimilarity >= RELEVANCE_FLOOR (0.32)`, and nearly any question scores 0.45–0.6 against some chunk.

Fix: raise or rethink the gate when no movie is matched (for example, require a keyword hit as well as similarity). For a reference word with nothing to refer back to, skip evidence and add a prompt rule to ask which movie is meant.

## W3: Follow-up carry-over only looks one user message back

- **"Tell me about Inception → Thanks! → Who composed the music for it?"**: the previous user message is "Thanks!", so no movie is carried over. Retrieval returned Music sections of random films, and "Hans Zimmer" appears only in *Rango*'s Music chunk. The model can still recover with `<retrieve movie="Inception"/>`, since the history names it.
- **"Tell me about Inception → Tell me about Interstellar → Who directed the other one?"** carries *Interstellar*, the last movie, not "the other one". The answer happens to be the same (Nolan).

Fix: walk back through the user messages to the most recent one that names a movie. "The other one" can stay with the model (`<retrieve>`).

## W4: The related-movies block is noisy and redundant

Every movie prompt carries about 6 related movies with full credits, about 800 tokens. The model needed them in 2 of 100 cases (the "movies like X" recommendations). The ranking is also poor:
- When the shared link is a broad genre, related movies come back in alphabetical order. 12 Angry Men got *3 Idiots*, *A Beautiful Mind*, *About Time*, *A.I.*, *Alexander* and *Ali*.
- For Inception, "related" mixes Nolan films with *Aliens* and *Gravity*.

`<db>{"op":"related"}` already lets the model ask for related movies when it needs them.

Fix: drop the always-on `<related_movies>` block and rely on the `related` lookup, or rank related movies by shared director/cast first and genre overlap second.

## W5: Catalog and chunk data quality

- **3,387 person names start with a list marker**, so cast lines read "cast: \* Ellen Burstyn, \* Anne Hathaway…".
- **13 chunks contain raw wiki markup.** Arrival's infobox reads `* [[filmnation entertainment]] … }} | distributor: …` and `url:` / `archive-url:` lines.
- **77 chunks are under 60 characters**, e.g. `"`, `P.`, `O.`.
- **Lead chunks keep the article's opening note** ("This article is about the 1999 film. For the franchise…").
- **A sentence was split at "RogerEbert.com"**, leaving a chunk that starts "com gave the film…".
- A movie titled *Epic* (2013) shows up in "epic movies" questions. The Epic genre itself exists (56 movies), so `<db>` handles those questions correctly.

Fix: clean names and infobox values at ingestion, drop the article's opening note, merge or drop fragment chunks, and don't split sentences at domain names.

## W6: Lookups depend on the model choosing `<db>`

20/100 cases are answerable only through an operation. That includes filmographies, "top 3 highest-grossing", "oldest movie", "movies under 90 minutes", "English movies", decade and genre filters, and "more by that director or actor". The prompt lists `<db>` with examples, but on 2026-12-02 the live model (`@cf/openai/gpt-oss-120b`) answered "Top 3 highest-grossing movies" and "Which films did Hans Zimmer score?" from retrieved chunks instead, giving a wrong top 3. "Movies under 90 minutes" did use `<db>` correctly.

Fix: measure first with the live smoke run. If lookups are often skipped, the options are:
- sharper prompt examples for ranking and filmography questions;
- running `<db>` inside the agentic loop so the model sees the rows;
- flagging list-shaped questions so grounding rejects an uncited list.

## Status (2026-12-03)

- **W1 fixed:** Wikipedia redirects stored as aliases, Wikidata series as `collection`, `<db>` `collection` filter; backfilled (2,079 aliases, 233 series).
- **W2 fixed:** relevance needs similarity ≥ 0.42 plus a keyword hit when no movie matched; dangling "it" gets no evidence and a clarify rule. A stronger embedding model (bge-small) was tested and did not separate better. 20/25 off-topic questions now blocked, 102/102 movie questions kept.
- **W3 fixed:** carry-over walks back to the last user message naming a movie.
- **W4 fixed:** always-on related-movies block removed (~32% smaller evidence); "movies like X" via `<db>` `related`, ranked by shared director, cast, genre overlap, then year.
- **W5 fixed:** infobox parsing (comments/refs removed first, all list templates, bullets stripped), hatnotes and navboxes dropped, fragment chunks dropped; all movies re-ingested.
- W6 open: to be measured in the live smoke run.

## Next step

Run the live smoke (`pnpm smoke`, 92 cases) against the answer model and add the real score next to this walk-through. W1–W5 are pipeline and data fixes that don't depend on it. W6 does.
