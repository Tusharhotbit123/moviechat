# Bug report 05: Model instruction-following, with target services (smoke 89%)

**Date:** 2026-11-30 · **Run:** `backend/evaluation-output/question-tests/2026-11-29T18-59-36-328Z/` · **Model:** `sarvam:sarvam-105b`
**Pipeline:** commit `3f174d89` + uncommitted fixes (B3 genres, B6 scorer, D1 model-decided `<retrieve>`, D2 typo guard, D3 few-shots, D4 prompt + single-rule grounding, D5 generic tag strip).
**Smoke set:** 92 cases. **Result: 82/92 (89.1%)**; the previous run on the same code scored 83/92, so ±1 is model variance.

**Target service** = the code that must change to fix the failure. Evidence is from stored turn metadata (`retrieveRequest`, `dbOperation`, `matchedMovies`, `groundingRule`) and the replies.

## Update: reasoning on (same day)

Following this report, Sarvam's reasoning was raised from `none` to `low`, and the reply budget made configurable (`ANSWER_MAX_TOKENS`, now 8000). Root cause of the empty replies seen while testing: reasoning tokens count against `max_tokens`; at 1,500 Sarvam sometimes spent 1,499 tokens thinking (`finish_reason: length`, `content: null`). E2 (person follow-ups like "What else has that director made?") was accepted as asking too much of a small model without being specific.

**Result: 88/92 (95.7%)**, run `2026-11-29T19-14-03-434Z`: follow-ups 8/11 (was 3/11), 0 empty replies, the trailing "couldn't find" gone. Latency p50 6.1 s, p95 28 s (was 0.5 s / 1.8 s).

## Summary

| # | Root cause | Target service | Failures |
|---|---|---|---|
| E1 | Sarvam doesn't ask for the earlier movie (`<retrieve>`) on follow-ups | `prompt-assembly/system-prompt.ts` (rules 3, 4, 11) · model settings in `generation/llm-generation.service.ts` | 5 |
| E2 | Sarvam doesn't turn a person follow-up into a filmography lookup | `prompt-assembly/system-prompt.ts` (rule 10) | 2 |
| E3 | "I couldn't find that…" is appended to a correct answer again | `prompt-assembly/system-prompt.ts` (rule 4) · or `postprocessing/` | 3 (2 overlap E2) |
| E4 | Sarvam skips the lookup for a list question | `prompt-assembly/system-prompt.ts` (rule 10) | 1 |
| E5 | The requested movie was retrieved, but the second answer is "couldn't find" | `chat-pipeline.service.ts` (second pass) · `retrieval/retrieval.service.ts` | 1 |

**Common root cause:** instruction-following. The system prompt has grown to 6.4 KB (11 rules, ~15 examples), and `sarvam-105b` runs with `SARVAM_REASONING_EFFORT=none`. Rules that work in one run are ignored in the next (M10 passed in the previous run and failed in this one). The mechanisms themselves are tested: 197/197 unit tests, including the `<retrieve>` second pass end to end.

---

## E1: No `<retrieve>` on follow-ups (5)

**Target:** `src/services/chat/prompt-assembly/system-prompt.ts` (rules 3, 4, 11); model settings (`SARVAM_REASONING_EFFORT`) used by `src/services/chat/generation/llm-generation.service.ts`.

**Why:** retrieval sees only the current message, so the evidence for "it" is about the wrong movie (or nothing). By design the model resolves the reference and asks for the right movie with `<retrieve movie="…"/>`, but it rarely does. Rule 3 now stops it from answering about the wrong movie, so it falls back to "couldn't find" instead of asking.

| Conversation | `retrieveRequest` | Reply |
|---|---|---|
| Tell me about Inception / **Who directed it?** | none | "I couldn't find that" |
| Inception / Thanks! / **Who composed the music for it?** | none | "I couldn't find that" |
| How much did Inception make? / **Was that more than its budget?** | none | "I couldn't find that" |
| Inception / Interstellar / **Who directed the other one?** | none | "The other one is The Other Guys…" (answered from wrong evidence) |
| **Who directed it?** (single turn, no history) | `It (2017)` | "It (2017) was directed by Andy Muschietti" (no history, so this reading is defensible; the test expects a clarifying question) |

Where it does fire, it works: "Who directed Dune? / I mean the 1984 one" → `retrieveRequest: Dune (1984)` → resolved and retrieved (see E5 for this run's answer).

**Fix direction (model stays the decision layer):**
1. Raise `SARVAM_REASONING_EFFORT` from `none` to `low` and measure: this targets instruction-following directly, with no code change.
2. Shorten the prompt: move the lookup examples (rule 10) into a compact table, so rules 3/4/11 aren't buried.

## E2: Person follow-ups don't become a filmography lookup (2)

**Target:** `src/services/chat/prompt-assembly/system-prompt.ts` (rule 10 examples).

**Why:** the answer needs the person from the earlier answer ("Christopher Nolan", "Leonardo DiCaprio") turned into a `filmography` lookup. Rule 10 has exactly these two examples, but there is no `dbOperation` on either turn:

| Conversation | `dbOperation` | Reply |
|---|---|---|
| Who directed Inception? / **What else has that director made?** | none | "Inception was directed by Christopher Nolan [1]. I couldn't find that…" |
| Who stars in Inception? / **What else has that actor been in?** | none | "The actor from Inception is Leonardo DiCaprio [1]. I couldn't find that…" |

The model identifies the person correctly (the reference is resolved), but doesn't declare the lookup. Same fix direction as E1.

## E3: Trailing "I couldn't find that…" is back (3)

**Target:** `src/services/chat/prompt-assembly/system-prompt.ts` (rule 4). Alternatively `src/services/chat/postprocessing/` (a deterministic strip), which was considered over-engineering on 2026-11-30.

**Why:** rule 4 now says never to add the not-found sentence to an answer. That held in the previous run (Best Picture passed) but not in this one:

| Question | Reply |
|---|---|
| Was Inception nominated for Best Picture? | "Inception was nominated for Best Picture at the 83rd Academy Awards [1]. I couldn't find that in the knowledge base." |
| (E2's two follow-ups) | answer + "I couldn't find that…" |

**Fix direction:** prompt-only fixes don't hold reliably with this model. Either accept a deterministic strip of a trailing not-found sentence after a cited answer (one line in post-processing), or rely on E1's reasoning-effort change.

## E4: Lookup skipped for a list question (1)

**Target:** `src/services/chat/prompt-assembly/system-prompt.ts` (rule 10).

| Question | `dbOperation` | Reply |
|---|---|---|
| Which films did Alan Silvestri score? | none | "I couldn't find that" |

The exact question is a rule-10 example, and it passed in earlier runs: non-deterministic compliance.

## E5: Requested movie retrieved, second answer still "couldn't find" (1)

**Target:** `src/services/chat/chat-pipeline.service.ts` (second pass after `<retrieve>`); possibly `src/services/chat/retrieval/retrieval.service.ts` (search text for the requested movie).

| Conversation | `retrieveRequest` → resolved | Reply |
|---|---|---|
| Who directed Dune? / **I mean the 1984 one** | Dune (1984) → Dune (1984) | "I couldn't find that" |

The previous run's answer for the same turn was "Dune (1984) was directed by David Lynch". The director is in the catalog facts for the matched movie, so the evidence was present. Likely the same instruction-following variance, but the second pass's prompt is worth checking: the history still contains the first question about *Dune* (2021).

---

## Suggested order

1. **E1–E4 together:** try `SARVAM_REASONING_EFFORT=low` and rerun the smoke set; a config change that targets the common cause.
2. **Prompt:** compress the rule-10 examples so rules 3, 4 and 11 stand out.
3. **E3:** decide whether a one-line trailing-sentence strip is acceptable if the prompt still doesn't hold.
4. **E5:** inspect the second-pass prompt for *Dune* (1984).
