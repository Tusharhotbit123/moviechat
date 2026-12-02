# Bug report 10: Batch 1 with Claude as the answer model

**Date:** 2026-12-02 · **Commit:** `64ee8041` (+ smoke runner change, uncommitted) · **Set:** `docs/testing/test-cases/batches/batch-01.jsonl`, the first **512 of 756** cases (16 slices of 32). The rest were not run, by decision.

**Score:** **482/512 (94.1%)** with the old batch scorer, copied unchanged from the deleted `scripts/question-tests/run.ts`. 30 failed, and 0 cases were skipped.
- **Of the 30 failures, about 11 are real** pipeline or data bugs (B1, B3, B5, B6).
- **The other 19** come from the test set, the scorer, or the catalog being larger than the 100-movie pool (B2, B4, B7).
- **Report 07** (Sarvam, old pipeline) scored 533/610 valid = 87.4%.

## Method

- **The real pipeline:** each case ran through `ChatService.run` with fresh history. `GenerationService.reply` was swapped out in a scratch harness, outside the repo.
- **Claude as the model:** every model call was written to a file and answered by a Claude agent, 16 agents with one per slice. Each saw only the system prompt and the request: history, sources and question.
- **Blind:** the agents had no access to the code or the expected answers.
- **`<db>` and `<retrieve>` ran for real:** `<db>` rows are rendered by code, so there's no second model call; `<retrieve>` triggers a second call.
- **Volume:** about 610 prompts, roughly 2.8M agent tokens.

**Caveats**
- A re-ingest left over from an earlier session finished about 2 minutes after the run started. The first 1–2 cases of slices 0–7 may have seen chunks being rewritten.
- The agents admitted 3 grounding slips, each a fact carried over from an earlier prompt: D8-0025, M1-0105, E2-0095. The scorer didn't catch them. A real model wouldn't have this problem, because it has no memory between requests.

| Expect type | Pass |
|---|---|
| fact | 282/290 |
| grounded | 95/95 |
| list | 28/28 |
| identify, not_found, grounded_or_not_found, smalltalk | 41/41 |
| not_available | 6/7 |
| subset | 15/18 |
| **recommend** | **15/33** |

Recommendations (category I: 13/27) account for most of the failures.

## B1: `related` lookups fail for short titles (real bug, 4 cases)

The four failing cases are I1-0078 ("If I liked Up…"), I1-0082 ("Movies like Her"), I1-0100 and I1-0102 (Coco).
- **What the model did:** it asked for `<db>{"op":"related","movie":"Coco","limit":5}</db>`, which is correct.
- **What came back:** zero rows, so the user got "Some movies like Coco: I couldn't find any movies matching that in the knowledge base."
- **Check:** `lookup({kind:'match', text})` returns `[]` for "Up", "Her" and "Coco", but finds "Inception" and "Moonlight".

**Cause:** `movieMetadata.repository.ts:157` makes a single-word title of 4 characters or less, or all digits, need a cue word ("watch Up", "the movie Her"), unless `titleLookup` is set. The `related` branch (`:356`) calls `lookup({ kind: 'match', text: operation.movie })` without `titleLookup`, so a bare short title never matches.

**Fix:** pass the title-lookup flag (and the year if given) from the `related` op, as `<retrieve>` does.

## B2: Filmography lookups for people with one film in the catalog (test or data limit, 7 cases)

The cases:
- Frank Sinatra: I3-0024, M6-0024
- Sergi López: I3-0048
- Orson Welles: M2-0062
- Stanley Donen: I2-0065
- George Lucas: M2-0069
- Barry Jenkins: I2-0084

The lookups were correct. The database really does hold only one film for each person (checked in `movie_people`), so "none" is the true answer. The test expects a recommendation anyway.

Two things to fix even so:
- **Awkward reply:** the code glues the model's lead-in to the not-found sentence: "Other films by Orson Welles: I couldn't find any movies matching that in the knowledge base." When there are no rows, the reply should be a single clean sentence, for example "Citizen Kane is the only Orson Welles film in the catalog."
- **Two directors:** I2-0065 asks about *Singin' in the Rain*, which Stanley Donen co-directed with Gene Kelly. A filmography lookup takes only one director, so Kelly was left out.

## B3: Genre data is noisy (real bug, 2 failures, many prompts affected)

- **The failures:** I4-0008 ("Recommend a good musical movie") listed *King Kong* (1933) and *Back to the Future*; I7-0042 (musicals of the 2010s) listed *Toy Story 3*, *Tron: Legacy* and others. Both came from `movie_genres`.
- **Other wrong genres the agents saw in facts lines:**
  - **"Musical":** It, Endgame, Up, Back to the Future, Godfather III
  - **"Documentary":** Lion King 1994, Schindler's List, Apocalypse Now
  - **"Horror":** Inception
  - **"Western":** The Haunting

The genre mapping at ingestion is picking up stray words, probably from categories or navbox text.

## B4: Scorer false negatives (10 cases)

**Valid list answers with titles outside the 100-movie pool (6):** I2-0025 (*Ocean's Twelve*/*Thirteen*), M2-0054 (Cuarón), I3-0074 (Downey Jr.), I3-0089 (Gosling), I2-0096 (*The Green Mile*) and J2-0063 ("Movies after 2003"). The `recommend` check only recognises pool titles or titles in `*italics*`/"quotes", and these list rows are plain `- Title (year)`. Separately, the catalog now has 638 movies, not the 100-movie pool, so pool-scoped list questions can't be compared directly.

**Strict matching (4):**
- A7-0017 wants "दंगल".
- R3-0072 wants "Anthony Russo", but the answer says "Anthony and Joe Russo".
- G5-0030 wants "no", but the answer says "There's no record here of… being nominated".
- F8-0021 wants a not-available phrase, but the answer says "There's nothing here about… on Netflix".

## B5: Facts missing from the sources (4 cases)

- **G5-0017:** Dune (2021) "nominated for ten Academy Awards" is in the sources, but the categories aren't, so Best Picture can't be confirmed.
- **A10-0021:** the sequel to *It* is described, but "It Chapter Two" is never named.
- **B9-0118:** Miyu Irino is in the cast, but his character (Haku) isn't.
- **D9-0016:** *L.A. Takedown* wasn't in the retrieved Heat passages.

Related: `<retrieve section=…>` only offers `Plot`, so the model can't ask for Accolades or Cast (also flagged in G4-0071 and B8-0064).

## B6: Language filter uses only the first language (real bug, 1 case)

L4-0002 ("Do you have Sicilian movies?"): the model asked for `filter language=Sicilian`, which came back empty. *The Godfather Part II*'s infobox says "English, Sicilian", but `movies.language` stores only "English".

## B7: Ambiguous "that actor" (test design, 2 cases)

In M6-0041 (Totoro) and M6-0087 (The Departed), the previous answer named 7–20 actors, so the agent asked "Which actor do you mean?". The test expects a recommendation. Another agent picked the top-billed actor in M6-0090 and passed. The system prompt only covers a reference word with nothing before it to refer to, not one with several candidates; its example implies picking the lead. Decide which behaviour you want, then align the prompt and the test.

## Found by the agents, not scored as failures

- **Catalog data errors:**
  - **Aliens:** listed as 1979 in about 12 prompts; the real year is 1986, and the facts disagree with the passage text.
  - **Casablanca budget:** "$878 billion"; the infobox says $878,000–$1 million.
  - **Other budgets:** City of God's budget is "$10 million", which should be R$10 million; Rashomon's is "$0 million"; RRR's is just "crore".
  - **Seven Samurai gross:** garbled ("Japan:, Japan rentals:, USA:, $145,800").
  - **Wiki template text:** `}}`, `{{Plainlist|` and `*` left in cast, country, music and writer fields (Dune 1984, Coco, Singin' in the Rain, The Dark Knight).
  - **Dune (1984):** no cast, and its Lead passage is a David Lynch filmography navbox.
- **Same-title grouping (K1-0158, Dune 1984 vs 2021):** passages about the 2021 film appeared inside `<movie title="Dune" year="1984">`.
- **"Which one is longer?" after comparing two movies (M4-0019, M4-0025, M4-0047):** each turn's sources covered only one of the two movies (a `<retrieve>` replaces the sources instead of adding to them), so both runtimes were never in one prompt.
- **Rules that conflict (flagged in 8 slices):**
  - "When comparing named movies by year, runtime or box office, a `top` lookup ranks only those movies" can't be followed: `<db>` has no field for naming the movies. It also conflicts with "don't look up what the information already answers".
  - The "<director> + <actor> film" example forces a `<db>` filter even when the sources already name the movie (H3-0067, H3-0114, H3-0131).
  - "Retrieve the Plot only when no Plot passage answers it" is unclear when a partial plot is shown (D1-0012, D1-0039, D1-0145, D1-0164).
- **History:** earlier answers are replayed with citations renumbered (`[F1][2]` → `[1][2]`) and sometimes cut off with "…", so the old labels don't match the current sources. Harmless so far, but a model could copy wrong labels.
- **No data:** no streaming availability or age rating (F8, A8). Replies gave a partial answer and named the gap, which is acceptable.

## Checked and dismissed

- **"`<retrieve>` for a made-up title gets no reply"** (flagged in 6 slices): the pipeline answers "I couldn't find that in the knowledge base." itself. All 11 O1 cases passed.
- **"`<db>` results never come back to the model":** that's by design. Rows are rendered by code (postprocessing `listRows`).

## Suggested order

1. **B1:** pass the title-lookup flag in `related`; a one-line fix.
2. **B3 and the data errors:** genre mapping, the year, budget currency and wiki-template parsing at ingestion, then re-ingest.
3. **B2:** a clean not-found sentence when a list lookup comes back empty.
4. **Prompt:** remove or reword the `top`-for-named-movies rule and the H3 example, and add a rule for a reference with several candidates.
5. **B4 and B7:** scorer and test fixes, so the score reflects real failures.
