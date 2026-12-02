# Bug report 11: Gap batch with Claude as the answer model

**Date:** 2026-12-02 · **Commit:** `03b2cbb9` (backend unchanged since `64ee8041`) · **Set:** `docs/testing/test-cases/batches/gaps-01.jsonl`, all **500** cases. They cover the 59 question categories that no earlier batch covered.

**Score:** **400/440 (90.9%)** of the cases that count, using the batch-1 scorer unchanged. The other 60 cases were skipped because they only hold for the 100-movie pool (counts and superlatives), and 36 of those would have passed anyway.
- **34 of the 40 failures are real** pipeline or data bugs (G1–G4).
- **The other 6** come from the scorer or the test set (G5).
- **Leaving out the scorer and test-set misses, the score is about 406/440 (92%).**

There were no pipeline errors. 484 turns ended with SUCCESS and 16 with INSUFFICIENT_EVIDENCE.

## Method

The setup is the same as in [report 10](10-batch-01-agent-run-94pct.md).
- **The real pipeline:** each case ran through `ChatService.run`. Multi-turn cases carried their history.
- **Claude as the model:** `GenerationService.reply` was swapped for a file handoff in a scratch harness. Four Claude agents, one per slice of 125 cases, answered every model call.
- **Blind:** the agents had no access to the code or the expected answers.
- **Lookups ran for real:** `<db>` and `<retrieve>` executed against the live catalog.
- **Volume:** 601 prompts. Most cases needed one model call (408), 84 needed two and 8 needed three or more.

| Group | Pass | Notes |
|---|---|---|
| B, D, E, F, G, H, J (scored), K4/K5, L, M3/M7/M8, N (most), O2, R5, R9, S2–S5 | 100% | Many of these passed only because the agent worked around retrieval. See G6–G8. |
| C5 two actors together | **0/9** | G1 |
| I5 by theme | **2/9** | G3 |
| I6 mood · I9 exclusions · I10 occasion | 4/8 · 4/9 · 5/8 | G2, G3 |
| R8 negation | 6/8 | G3 |
| C7, I8, K6, K7, M5, M9, N7, N10, B2 | each lost 1–2 | G1, G4, G5 |

## Primary bugs: cases that failed

These are real pipeline or data bugs: 34 of the 40 failures.

### G1: A lookup the catalog can't run leaves a dangling lead-in (real bug, 12 scored cases + 1 skipped)

The affected cases are all 9 C5 cases, K6-G001, N10-G006, I9-G009 and J6-G001 (skipped).
- **What the user sees:** a reply that is only the lead-in, ending in a colon, for example "Films featuring both of them:".
- **What the model sent:** a `<db>` query that fails schema validation in `postprocessing.service.ts:20-55`:
  - `"actor": ["Christian Bale","Michael Caine"]`: `actor` only takes one name.
  - `"where": {"title": [...]}` to rank named movies: `title` isn't a where field.
  - `"sort": "box_office"`: `sort` must be an object.
- **Why the reply is broken:** `chat.service.ts:125-127` throws away an invalid operation and keeps the model's own text. For a `<db>` reply, that text is only the lead-in sentence.
- **The prompt invites some of these queries:**
  - `systemPrompt.ts` says "When comparing named movies by year, runtime or box office, a 'top' lookup ranks only those movies", but no field can name them.
  - "Movies with both X and Y" is a common question, and the schema has no way to ask it.
- **Fix direction:**
  - Give an invalid `<db>` a second model turn, or fall back to the not-found sentence. Never return a lead-in on its own.
  - Add a list of titles to the where clause for `top`, and allow `actor` to take several names that must all match.

### G2: Wrong catalog data shows up in genre and mood answers (data, 9 cases)

| Bad value | Cases |
|---|---|
| Aliens dated 1979 and tagged horror, so it is listed next to Alien | I6-G002, I10-G004, I9-G004 |
| King Kong (1933) and Back to the Future tagged Musical, King Kong also tagged action | I9-G006, I10-G007 |
| Pulp Fiction tagged romantic | I6-G007 |
| The Godfather Part III tagged Fantasy | I9-G008 |
| Citizen Kane tagged War | I9-G005 |
| Dune (1984) facts have no cast, so Paul Atreides is unknown | K7-G008 |

All four agents also reported these:
- Casablanca's budget reads "$878 billion".
- Inception is tagged Horror.
- Wiki markup is left in the cast, country and editor fields (`{{Plainlist|`, `}}`), for example in Inception, Avatar, Soul, Coco and The Dark Knight.
- Most of these were already listed in reports 08 and 10, and they are still not fixed.

### G3: Theme, mood and exclusion requests have no data path (real gap, 10 cases)

The affected cases are I5-G001/002/003/004/005/007/008, I6-G008, R8-G002 and R8-G007.
- **Themes ("time travel", "World War II", "prison", "dreams"):** these go to plain retrieval, and the matches are on words, not meaning.
  - For "time travel" it returned About Time, Jack the Giant Slayer and Wrath of the Titans.
  - For "prison" it returned The Green Mile and The Perfect Storm, then The Dark Knight.
  - The obvious pool matches (Back to the Future, Dunkirk, Schindler's List) were never retrieved.
- **Missing filters:** `<db>` can't exclude a genre ("Spielberg films that aren't about war"), filter by studio ("Pixar", "Marvel"), filter by mood or theme, or exclude a director.
  - The model fell back on listing everything ("check each one's genres for war").
  - For "not Nolan" and "not Marvel" it listed titles to leave out from memory.
- **Fix direction:**
  - Add `exclude` for genre and director to the where clause.
  - Add a studio or company field.
  - For themes, run a semantic search over Plot sections, as `question-coverage.md` I5 already plans.

### G4: Lookups that should match come back empty (real bug, 3 cases)

- **M9-G001 ("Movies like Up" → "more") and C7-G003 ("cast like Heat"):** `related` returned no rows. This is **report 10 B1 still open**: `related` misses short titles (Up, Heat, Her, Coco).
- **N7-G003 ("the Godfather one with Andy García"):** the filter on `collection: "The Godfather"` with `actor: "Andy García"` returned nothing.
  - The `people` table has **two records** for him. "Andy Garcia" is linked to The Godfather Part III and Rio 2. "Andy García" is linked to the three Ocean's films.
  - The filter matched the accented record, which has no Godfather film.
  - Ingestion needs to merge names that differ only by accents, and matching should ignore accents.

## Secondary bugs: cases that passed only through workarounds

These cases passed only because the stand-in model was resourceful, for example by naming a film from its own knowledge or sending an extra retrieve. A weaker model, or Sarvam, would likely fail them.

### G6: Retrieval misses
- **Plot, scene and quote identification (H1, H2, H4, R5):** most came back with `<sources>none</sources>` or the wrong film (A.I. for Inception, The Island for Jurassic Park). The agents named the film from their own knowledge and then asked for it with `<retrieve>`.
  - This puts recall in the model's own knowledge, not in the pipeline. It's a grounding risk.
  - Even after fetching the right film, the quote often isn't in the text (H4-G004, G006 and G007).
- **Aliases and transliterations:**
  - "TDK" returned no sources at all.
  - "LOTR 1", "EEAAO", "HP1" and "Gisaengchung" didn't resolve.
  - "2012" was read as a year and pulled in films from 2012 (N9-G004), while N9-G003 worked.
- **Character-only questions:** "Why does Cobb spin the top?" with no title gets no sources (D6-G001).
- **Setting questions:** "Where is X set?" pulls Filming sections before Plot (D5-G001, G005).

### G7: Follow-ups lose the movie being discussed
- "Who directed the sequel?" and "What year did each come out?" pulled the "Sequel" sections of unrelated films (Pacific Rim, Rio 2, Red 2) or random films. This happened in M7-G001, G003, G005 and G006, and in M3-G003.
- Each needed an extra retrieve turn.
- Pushback turns ("are you sure?") re-retrieve different passages, so the earlier citation is gone (S4, Titanic).

### G8: Small talk and style instructions trigger retrieval
- "Please answer in Hindi" retrieved 8 unrelated films.
- "Talk to me like a pirate" retrieved Pirates of the Caribbean.
- "thanks, that was helpful" got full retrieval, while other thank-yous got none.

### G9: Wrong answers hidden by skipped cases
- **J9-G001 "Which film here won the most Oscars?":** it answered that Gravity and Everything Everywhere All at Once are tied with 7. Titanic, with 11, is in the catalog. There is no awards lookup, so the model ranked whatever passages came back.
- **L3 averages:** there is no aggregate operation, so the model averaged the runtimes it happened to see. Toy Story 2 and 3 have no runtime in the facts. Three of the six answers gave a wrong average and the other three gave none.

### G10: Index quality
- **Bibliography and reference chunks are indexed** and crowd out content, for example in Seven Samurai, Spirited Away, Citizen Kane and Miyazaki queries.
- **Remake chunks are filed under the wrong movie:** The Lion King (2019) text appears under the 1994 film, and A Star Is Born (2018) text under 1954.
- **`related` filler:** it pads results with off-genre titles, for example Zookeeper for Parasite.
- **Filmography is capped at 10 without saying so.**

## Not bugs

### G5: Scorer and test-set misses (6 cases)

| Case | Why it failed |
|---|---|
| B2-G008 | "Joel and Ethan Coen" doesn't contain the exact string "Joel Coen". |
| M5-G008 | "$2.924 billion" doesn't match the expected "2.92" because of a word boundary. |
| I10-G008 | The scorer read "Ali (2001)" as the pool film *2001*. |
| I6-G006 | Rashomon is a fair "tense" pick; the allowed set was too narrow. |
| C7-G004 | It recommended Scorsese films (The Aviator, Shutter Island). The scorer only credits pool titles or quoted titles. The real issue is that no cast-overlap lookup exists, so `related` gave director matches. |
| I8-G009 | Black Swan isn't in the catalog. The reply recommended Taxi Driver, which isn't a pool title. |

## Status (2026-12-02)

- **G1 fixed in code:** an invalid lookup goes back to the model once with the exact reason; a lookup that stays invalid gives a clear sentence, never a bare lead-in. `actor` and the other people fields take several names, `where.title` ranks named movies, and `sort` may be a bare field name.
- **G2 fixed in data:** Wikidata gap-filling, template clean-up and a full re-ingest.
- **G3 fixed in code and data:** `where.company`, `where.subject` and `where.not` (genre, studio, subject or people). Semantic theme search over Plot sections is still open.
- **G4 fixed:** `related` finds short titles, and people match without accents (duplicates merged in the data).
- **Re-run of the 40 failures (plus J6-G001), Claude as the model, 2 agents:** 29/40 now pass, and J6-G001 answers correctly. All 12 G1 cases pass, and so do the N7 and M9 cases from G4. Of the 11 still failing:
  - **6 are scorer or test-set misses (G5):** C7-G004, M5-G008, I6-G006, I10-G008 and I5-G001 (the scorer reads "(2001)" as the film *2001*), and I9-G005 (correct war films that aren't in the pool-only allowed list).
  - **5 are real:**
    - **I5-G004:** "dreams" doesn't match the subject "dream world", because subjects aren't singularised the way genres are.
    - **I5-G008:** the subject "death and the afterlife" is too long a phrase to match.
    - **I6-G008:** "calm" was mapped to the genre Family, and the catalog has no such genre. Moods still have no data path.
    - **I9-G009:** `not.company: "Marvel Studios"` lets Marvel Enterprises films through (Spider-Man, Hulk, X2).
    - **R8-G007:** Schindler's List isn't tagged War (genre data).
  - **Follow-up fixes (re-run of the 11, after the genre re-ingest: 3 more pass, about 432/440 or 98.2% overall):**
    - I5-G004 and I9-G009 are fixed: studios and subjects now match word by word, ignoring plurals.
    - I5-G008 has a prompt fix: subjects should be one or two words. Wikidata tags "death" but has no "afterlife" subject.
    - I6-G008 and R8-G007 are fixed by the genre rework (mapping version 3): the catalog now has Family films, and Schindler's List is tagged War.
    - **Still failing:** I5-G008, because the model still sent the whole phrase. I6-G008 now leads with Totoro, but "Family" also brings in Cutthroat Island and Space Jam, so moods still have no real data path. The other 6 are scorer or test-set misses.

## Priorities

1. **G1 (primary):** never send a bare lead-in. Also extend the `<db>` schema with title lists for `top` and several actors at once. It's small and fixes 12 cases.
2. **G4 (primary), with report 10 B1:** make short-title and accent-insensitive matching work for `related` and the filters.
3. **G2 (primary) and G10 (secondary):** a data clean-up pass over genres, years, markup, bibliography chunks and remake tagging. It touches every recommendation.
4. **G3 (primary):** exclusion filters, a studio field, and semantic theme search.
5. **G6 and G7 (secondary):** retrieval for plot descriptions and quotes, alias coverage, and carrying the referent into follow-ups.
