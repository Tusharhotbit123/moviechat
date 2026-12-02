# Catalog lookup: one `<db>` tag that covers every catalog question

**Status:** plan only, not implemented. **Date:** 2026-12-02.

## Why

The gap batch and the manual Sarvam run (bug report 11, plus the manual test on 2026-12-02) failed for the same reason again and again: the `<db>` lookup can only express a few fixed query shapes, and its rows go straight to the user without the model ever seeing them.

- **Constraints the tag can't hold:**
  - "Loved Inception and Interstellar, not Nolan": `related` takes one seed and ignores filters.
  - "War films not made in the US": there is no `not.country`.
  - "Average runtime of Pixar films": there is no aggregate operation.
  - "Which won Oscars?": there is no award data or lookup.
- **No chaining:** "Who scored The Dark Knight, and what else did they score?" needs a second lookup built on the first result. Today the model can't see the rows, so it can't build that second lookup.
- **A hidden rule in the code empties correct lookups:** with two or more named movies, the lookup is limited to those movies. So "fantasy, not Harry Potter or LOTR" returns nothing.
- **Plot, theme and mood questions** ("the man who tattoos clues on his body", "something calm") have no catalog path at all.

Sarvam already sends a `<db>` lookup on almost every list question, so the protocol works. What needs to grow is what the tag can express and what happens with its result.

## Decisions (already made)

1. **Tags only, no provider tool calling.** The lookup stays a `<db>{…}</db>` text tag, parsed and checked with zod. This keeps the backend independent of whether a model supports function calling. Memory: `tags-not-native-tools`.
2. **Results go back to the model.** Lookup rows return to the model as an internal turn, so it can check them, chain a further lookup and write the answer. A lookup can carry `"show": true` to print a plain list straight away and skip the extra model call. There are at most `DB_ROUNDS` = 3 lookups per user turn.
3. **The user never sees the intermediate steps.** Tags, rounds, errors and retries all stay internal; the response holds only the final answer and its sources.
4. **No hidden rules.** Named movies are only ever an explicit `titles` / `where.title`. The automatic "limit to the matched movies" rule in `chat.service.ts` is removed.
5. **The model decides.** The code runs exactly the lookup asked for and reports errors back. It never rewrites the query.

## The tag

One JSON object per `<db>` block. Unknown keys are refused, and the error goes back to the model as now (`ParsedReply.error`, one retry).

```jsonc
{
  "op": "find" | "similar" | "aggregate" | "people" | "awards" | "search",
  "where": { … },            // filters, all ops except people
  "sort": { "field": "…", "direction": "asc" | "desc" },
  "limit": 10,               // 1–20
  "offset": 0,               // paging, for "more"
  "exclude": ["Title"],      // movies to leave out (e.g. ones already shown)
  "show": false,             // true: print the rows as the answer, no extra model call
  // op-specific fields below
}
```

### `where`: filters, the same for every op

- **Numbers:** `year`, `runtime`, `budget`, `box_office`. Each takes a number, or `{"gt"|"gte"|"lt"|"lte": n}`.
- **Text:** `title`, `genre`, `language`, `country`, `collection`, `company`, `subject`.
- **People:** `director`, `actor`, `writer`, `composer`, `producer`, `cinematographer`, `editor`.
- **Award:** `award`, e.g. `{"won": true, "name": "Academy Award", "category": "Best Picture"}`. This needs stage 3.
- **Value forms** (text and people fields):
  - `"x"` means that value.
  - `["x","y"]` means **any of** them.
  - `{"all": ["x","y"]}` means **all of** them, e.g. "both Bale and Caine".
- **Exclusions:** `not` holds the same text, people and award fields (any-of), e.g. `{"not": {"director": "Christopher Nolan", "country": "United States"}}`.
- **Matching** (as today): no case or accents, and the singular counts ("dreams" matches "dream world"). Genre synonyms apply. Titles go through the title match, so short titles like Up and Heat work.

Old ops stay accepted as aliases so existing prompts and models don't break: `filter` and `top` become `find`, `count` becomes `aggregate` with `fn: "count"`, `filmography` becomes `find`, and `related` with `movie` becomes `similar` with `movies`.

### Operations

| Op | Extra fields | Answers | Example |
|---|---|---|---|
| `find` | `sort.field`: year, runtime, budget, box_office, profit, return, title | Lists, rankings, filmographies, comparisons of named movies (`where.title`), "more" (`offset` / `exclude`) | "Nolan films with Michael Caine over 150 minutes, longest first" → `{"op":"find","where":{"director":"Christopher Nolan","actor":"Michael Caine","runtime":{"gt":150}},"sort":{"field":"runtime","direction":"desc"}}` |
| `similar` | `movies`: 1–5 seed titles | "Movies like X", two seeds, combined with any `where` / `not` | "Loved Inception and Interstellar, not Nolan" → `{"op":"similar","movies":["Inception","Interstellar"],"where":{"not":{"director":"Christopher Nolan"}}}` |
| `aggregate` | `fn`: count, avg, min, max, sum; `field` (not for count); `group`: year, decade, genre, director, actor, composer, country, language, company, collection | Counts, averages, "which director has the most films", per-decade numbers | "How many war films weren't made in the US?" → `{"op":"aggregate","fn":"count","where":{"genre":"War","not":{"country":"United States"}}}` |
| `people` | `movies` (titles), or `person` (a name); `role` | Cast and crew shared by movies; a person's frequent collaborators | "Which actor is in both The Matrix and LOTR?" → `{"op":"people","movies":["The Matrix","The Lord of the Rings: The Fellowship of the Ring"],"role":"actor"}` |
| `awards` | `movies` (titles), or `where`; `won` | A film's wins and nominations; films ranked by wins (stage 3) | "Which Tom Hanks 90s films won Oscars?" → `{"op":"awards","where":{"actor":"Tom Hanks","year":{"gte":1990,"lte":1999}},"award":"Academy Award","won":true}` |
| `search` | `text`; optional `where` | Plot and scene descriptions, themes without a subject tag, moods (stage 2) | "The man with memory loss who tattoos clues" → `{"op":"search","text":"man with short-term memory loss tattoos clues on his body"}` |

**`similar` scoring**, in SQL with the `where` and `not` conditions applied:
- 3 for each shared director;
- 2 for each shared actor, counting at most 3;
- 1 for each shared genre;
- 1 for each shared subject;
- 1 if any studio is shared.

Movies scoring 0 are dropped. Ties go to the release year nearest the seeds. The seed movies themselves are always excluded.

## What the model gets back

The result is an internal user turn. Each movie row gets a citation label `D<n>`, numbered across rounds:

```
<catalog_result op="find" total="23" shown="1-10">
[D1] Interstellar (2014) · 169 min · budget $165 million · box office $681 million · Science fiction, Drama · dir. Christopher Nolan · Matthew McConaughey, Anne Hathaway, Jessica Chastain · United States · English
[D2] …
</catalog_result>
Answer the question with these results. Cite rows like [D1]. If more is needed, send one more <db> lookup.
```

- **Aggregate** results come back as `label: value` lines, and people results as `name (role): n films — titles`.
- **Empty results** say so: `no movies matched`. The model can then loosen the lookup or answer honestly.
- **`total`** lets the model say "10 of 23" and offer "more".

## Chat loop (`ChatService.run`)

One loop handles both kinds of request, up to `RETRIEVE_ROUNDS` + `DB_ROUNDS` model calls:

1. The model replies.
2. **A `<retrieve>` request:** fetch the movie or section and answer again (unchanged).
3. **An invalid `<db>`:** send the reason back once (unchanged).
4. **A valid `<db>`** is run by `CatalogQueryRepository.run(operation)`:
   - **With `show`:** the answer is the model's lead-in plus `listRows`. The loop stops.
   - **Otherwise:** the history grows by the user prompt and the model's reply, the result block becomes the next user prompt, and the model is asked again.
5. **A plain reply** is the answer. It's grounded against the prompt's references plus every `D` reference, then goes through `finish`.
6. **If the rounds run out while the model still asks for a lookup:** run that lookup and show it as a list.

`metadata` records `dbOperations: [{ operation, rows, total }]` and `dbErrors`.

**Lead-in grounding:** a short `show` lead-in ending in ":" is kept even when it contains a number ("These are the top 5 …"). Today it's swapped for "Here is what I found in the catalog:".

**A retry call that fails** (rate limit, timeout) no longer fails the whole turn: the answer becomes the can't-run sentence.

## Code layout

| File | Change |
|---|---|
| `services/chat/5Postprocessing/dbOperation.schema.ts` (new) | zod schema, aliases, `DbOperation` / `DbResult` types. No class. |
| `services/chat/5Postprocessing/postprocessing.service.ts` | `parse` uses the new schema. `listRows` covers find/similar/aggregate/people. |
| `repositories/catalogQuery/catalogQuery.repository.ts` (new) | `CatalogQueryRepository.run(operation)`: the condition builder (moved from `MovieMetadataRepository`: `credited`, `inGenre`, `tagged`, plus country/language/collection/award), one private method per op, row details (genres, directors, top 3 cast). |
| `repositories/movieMetadata/movieMetadata.repository.ts` | Drops the `query` kind and the moved helpers. Keeps `match` and `node`. |
| `services/chat/3PromptAssembly/promptAssembly.service.ts` | `catalogResult(operation, result, firstRef)` renders the block and its `D` references. `Reference.kind` gains `'catalog'`. |
| `services/chat/3PromptAssembly/systemPrompt.ts` | The `<db>` section is rewritten around the six ops and the value forms, with one example per op and the "both X and Y" → `{"all": …}` example. It says results come back and that `show` is only for plain lists. It stays provider-neutral. |
| `services/chat/chat.service.ts` | The unified loop and `DB_ROUNDS`; the named-movie rule is removed; a failed retry falls back. |
| `services/ingestion/wikidataFacts.service.ts`, mapper, persistence (stage 3) | Awards from Wikidata P166 (won) and P1411 (nominated). The label "Academy Award for Best Picture" is split into award and category. `movie_awards` is replaced on re-ingest, and the mapper version goes to 4. |

## Stages

1. **Tag and loop:** `find`, `similar`, `aggregate`, `people`, `show`, results back to the model, aliases, prompt, tests.
   - Then re-run the 19 manual Sarvam questions and the 40 gap-batch failures.
2. **`search`:** embed `text` and search the chunk index (`MovieChunkRepository.searchByEmbedding`), restricted to the movies that pass `where`. Return the top movies with their best passage, cited as `D` rows.
   - Check: the Memento description, "movies about dreams" and "something calm".
3. **Awards:** the Wikidata award data, a re-ingest, then `where.award` and the `awards` op.
   - Check: "Most Oscar-winning film here" (Titanic, 11), and Tom Hanks 90s films → Oscars.

## Tests

- **Unit:**
  - Schema: value forms, aliases, `not` fields, error text.
  - `listRows` for every op.
  - The result block and its `D` reference numbering.
- **Repository:** a scratch script, as used before, runs each op against the live catalog.
- **End to end:** the 19 manual Sarvam questions (bugs listed in the manual test), the gap batch run against Sarvam (not the Claude stand-in), and the latency per turn.

## Open questions

- **Speed:** whether `show` keeps simple lists fast enough with Sarvam. Each extra round costs about 6–30 s.
- **A follow-up after "show":** whether the model needs the rows of a `show` list in the history for later turns ("tell me about the third one"). The answer text is already in the history, which may be enough.
- **Data:** whether `search` needs a plot-only index, because today's chunks mix in production and reception text.
