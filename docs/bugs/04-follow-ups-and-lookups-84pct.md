# Bug report 04: Follow-ups and lookups (smoke 84%)

**Date:** 2026-11-30 · **Run:** `backend/evaluation-output/question-tests/2026-11-29T18-33-55-362Z/` (rescored on the trimmed set) · **Model:** `sarvam:sarvam-105b`
**Pipeline:** commit `3f174d89` + B3 genre fix + B6 scorer fixes (uncommitted). See `docs/pipeline/message-response-cycle.md`.
**Smoke set:** 94 cases (the 5 pool-only facts, which need a 100-movie database, were removed). **Result: 79/94 (84.0%).**

Each failure was traced through the stored turn metadata (`matchedMovies`, `dbOperation`, `groundingRule`, `outcome`) and the reply text. Earlier report: `03-retrieval-rebuild-81pct.md` (B1–B6).

## Summary

| # | Root cause | Where | Failures | Was |
|---|---|---|---|---|
| D1 | Follow-ups are searched with the literal message | `retrieval/retrieval.service.ts` | 6 | B1 |
| D2 | Typo fallback matches person names to titles | `repositories/catalog/movie-match.repository.ts` | 2 | B2 |
| D3 | Sarvam answers instead of declaring a DB lookup | `prompt-assembly/system-prompt.ts` (rule 10) | 3 | B4 |
| D4 | A correct answer ends with "I couldn't find that…" | prompt rule 4 + `generation/grounding.service.ts` | 2 · **fixed** |
| D5 | Prompt tag `</answer>` leaks into a reply | `postprocessing/response-components.ts` | 0 (cosmetic) · **fixed** |

---

## D1: Follow-ups searched with the literal message (6)

**Why:** retrieval runs before the model and sees only the current message. Entity match finds no movie in "it" / "the other one", so semantic search embeds the bare words and lands on titles that look like them. The model resolves the reference from history, but only from the evidence retrieval found. All six turns have `matchedMovies: []`.

| Conversation (last turn in bold) | Reply |
|---|---|
| Tell me about Inception / **Who directed it?** | "The film It was directed by Andy Muschietti" |
| **Who directed it?** (single turn) | "It was directed by Andy Muschietti" |
| Inception / Interstellar / **Who directed the other one?** | "The other one is The Other Guys…" |
| Inception / Thanks! / **Who composed the music for it?** | "I couldn't find that" |
| Who directed Dune? / **I mean the 1984 one** | "The 1984 one is The Thing (1982)…" |
| How much did Inception make? / **Was that more than its budget?** | Answers the gross, then "I couldn't find…" (budget evidence missing) |

**Fix direction (decided 2026-11-30): the model decides; the pipeline assists.** No pipeline rule guesses what "it" refers to. The normal search still runs on the current message. Sarvam reads the history, resolves the reference, and when its evidence is about the wrong movie or missing, it declares what it needs (e.g. `<retrieve movie="Inception" topic="music"/>`, like the `<db>` lookup). The pipeline validates the movie against the catalog, retrieves exactly that, and calls Sarvam once more. No tag means no second call.

## D2: Typo fallback matches person names (2)

**Why:** when no title matches exactly, `matchMovies` allows one word of ≥ 5 letters to be up to 2 edits off. Person names are that close to short titles: "Nolan" → *Mulan* (2 edits), "DiCaprio" → *Sicario* (2 edits). Those movies get boosted, the real answer (*Inception*) is never retrieved, and the model says "couldn't find".

| Question | Reply |
|---|---|
| Which 2010 film did Christopher Nolan direct starring Leonardo DiCaprio? | "I couldn't find that" |
| That 2010 science fiction movie by Christopher Nolan | "I couldn't find that" |

These questions also describe a movie instead of naming it, so they should have been a `filter` lookup (year + director + actor); see D3.

**Fix direction:** skip the typo fallback for words that are part of a person name in the catalog (`people.name`); allow 2 edits only for words of ≥ 8 letters, 1 edit for 5–7.

## D3: Sarvam answers instead of declaring a lookup (3)

**Why:** prompt rule 10 asks for `<db>{…}</db>` on list questions, but Sarvam doesn't always comply. All three turns have no `dbOperation`:

| Question | What it did |
|---|---|
| Which films did Alan Silvestri score? | No lookup → "I couldn't find that" (an earlier run emitted the lookup and passed: non-deterministic) |
| Movies with Aamir Khan | No lookup → listed 2 of 3 films from the facts in the prompt |
| Recommend a good epic movie | No lookup → recommended *Noah* from `<related_movies>` instead of a `genre: Epic` filter |

**Fix direction:** more few-shot examples in rule 10 ("Movies with X" → `filmography` actor; "Recommend a good X movie" → `filter` genre; "Which YEAR film did X direct starring Y" → `filter`); later, the intent model can flag list questions so the prompt can require a lookup.

## D4: Correct answer followed by "I couldn't find that" (2) — fixed

**Fix (2026-11-30):** fixed at the source instead of patched. Prompt rule 4 now says to reply *only* with the not-found sentence when nothing answers, and never to add it to an answer. The grounding service lost its two patch rules: stripping a leading not-found sentence (now unneeded), and removing unknown citation markers (`CitationMapper` already drops them). It keeps one check: facts with no citation to a supplied label, when evidence existed.

**Why:** prompt rule 4 tells the model to answer what it can and "say in a few words what is missing". Sarvam often appends the full not-found sentence even when nothing is missing. Grounding rule 2 only strips that sentence when it **starts** the reply, not when it ends it. The scorer then sees a negation and fails the yes/no or "none" check.

| Question | Reply | Outcome |
|---|---|---|
| Was Inception nominated for Best Picture? | "Inception was nominated for Best Picture at the 83rd Academy Awards [1][2]. I couldn't find that in the knowledge base." | SUCCESS, scored fail |
| Which actors are in both 12 Angry Men and Contact? | "I couldn't find that in the knowledge base. The cast lists are provided separately, but…" | SUCCESS, scored fail (should say "none") |

**Fix direction:** strip a trailing "I couldn't find that in the knowledge base." when a cited answer precedes it (same idea as grounding rule 2, at the end), and reword rule 4 so a partial answer names what is missing instead of repeating the not-found sentence. For "actors in both", the facts hold both casts; the model should compare them and say "none".

## D5: `</answer>` tag leaks into a reply (cosmetic) — fixed

**Fix (2026-11-30):** `CitationNormalizer` also strips `<answer>`, `<response>` and `<reply>` tags. Verified on a full smoke run: 0 of 92 replies contain any prompt or invented tag.

**Why:** Sarvam sometimes closes its reply with a made-up `</answer>` tag (seen on "I mean the 1984 one"). `CitationNormalizer` strips the prompt's own tags (`facts`, `sources`, `movie`, `related_movies`, `db`) but not this one.

**Fix direction:** strip any lone `<answer>` / `</answer>` tag in `CitationNormalizer`.

## Not bugs

These cases fail in the smoke set but are outside the current design, not defects:

- **Negation in lookups** (future feature): "Movies that aren't epic" needs "genre is not Epic"; lookups only express what a movie *is*. Expansion: an optional `exclude_genre` in the whitelist (`db-operation.ts`), mapped to `NOT genres some { name contains … }` in `CatalogQueryRepository`.
- **"Where is it set?"**: ambiguous ("set" = story setting or filming sets); the bot's filming-locations reading is fair, and a user can ask "where does the story take place?".

## Suggested order

1. **D1** history entity match: 6 cases, no model call.
2. **D4** trailing not-found strip + rule 4 wording: 2 cases, small.
3. **D2** typo guard: 2 cases, small regression fix.
4. **D3** few-shot lookup examples: 3 cases.
5. **D5**: small.
