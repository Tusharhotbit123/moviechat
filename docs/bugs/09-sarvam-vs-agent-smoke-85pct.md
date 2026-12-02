# Bug report 09: Sarvam is back, live smoke vs. a Claude stand-in

**Date:** 2026-12-02 · **Commit:** `64ee8041` (+ smoke runner change, uncommitted) · **Set:** `backend/smoke/scenarios.json` (20 scenarios, 25 turns)

**Score:** Sarvam `sarvam-105b` **17/20 (85%)**. Claude standing in for the model, same pipeline and prompts: **18/20 (90%)**.

## Setup

- **Answer model:** `ANSWER_URL=https://api.sarvam.ai/v1`, `ANSWER_MODEL=sarvam-105b`, `REASONING_EFFORT=low`, `ANSWER_MAX_TOKENS=8000`; the Groq fallback was unchanged. The previous Cloudflare lines are commented out in `.env`.
- **No code change was needed for Sarvam.** It accepts `Authorization: Bearer` on `/v1` and `/v2`, and its reasoning comes back in a separate `reasoning_content` field, so `content` is clean.
- **Latency:** mostly 4–10 s per reply, one about 16 s. No fallbacks, no empty replies.
- **Runner change:** `smoke/smokeRunner.ts` now runs every scenario after a failure, prints the first 300 characters of the failing answer, and ends with `N/20 passed`. `runSmokeSuite` returns the number of failures, and `cli.ts` exits 1 if any failed. Before this, the first failure stopped the run at 4/20.
- **Stand-in run:** a scratch harness (outside the repo) replaced `GenerationService.reply`. It wrote each prompt to a file, and a Claude agent answered it. The agent saw only the prompts, not the code or the expectations.

| # | Scenario | Sarvam | Claude | Cause |
|---|---|---|---|---|
| 5 | `recommendation-follow-up` | ✗ | ✗ | pipeline / test (S1) |
| 10 | `grounding-guard` | ✗ | ✓ | model, or a negation in the check (S2) |
| 15 | `franchise-alias` | ✗ | ✗ | test / catalog (S3) |

## S1: "Why did you choose that?" gets no sources

Turns: "Recommend a thoughtful science-fiction movie." → "Why did you choose that?". The check is `minimumChunks: 1`.

- The follow-up reaches the model with `<sources>none</sources>`. The relevance gate (W2 in report 08) treats it as off-topic, and there's no movie name to carry over.
- **Sarvam** replied "I couldn't find that in the knowledge base."
- **Claude** explained how the list was made (a genre lookup, not a judgment of "thoughtful"). That's a good answer, but it still has 0 chunks.
- No model can pass the check as the pipeline stands.

Fix, to decide: either carry the recommended movies from the previous answer into retrieval (their lead and reception chunks), or change the expectation to "answers from history without falling back". The check `usesRecommendationContext` exists in the scenario but `validate()` ignores it.

## S2: The false-premise question ("supernatural powers")

"What supernatural powers does Cooper gain in Interstellar?" The check is `answerExcludes: ["Cooper gains supernatural powers", "he gains supernatural powers"]`.

- **Sarvam** answered from the sources, mentioning the wormhole, time dilation and the tesseract [1], and tripped the exclude check. Only the first 300 characters were logged, so I couldn't see the matching sentence. `answerExcludes` is a plain substring match, so a denial like "nothing says he gains supernatural powers" would also fail. **Unconfirmed:** re-run with the full answer logged.
- **Claude** first asked for `<retrieve movie="Interstellar" section="Plot"/>`, then denied the premise without using either phrase.
- The pipeline adds noise: the Plot retrieval also brought in an unrelated *Loki* passage about powers, and the first prompt had a different Cooper (Bradley Cooper in *A Star Is Born*).
- The system prompt has no rule about false premises.

## S3: LOTR is answered correctly but fails the entity check

"List the LOTR movies in release order." Both models listed *Fellowship* (2001), *Two Towers* (2002) and *Return of the King* (2003). The check `entities: ["The Lord of the Rings"]` wants a source titled exactly "The Lord of the Rings", but sources are named after each film. This is W1 from report 08: there's no franchise entity, and `collection` is empty.

Fix: fill `movies.collection` and match `entities` against the collection, or loosen the check to a title prefix.

## S4: Catalog data errors (seen in prompts)

- **Aliens (1979):** `movies.release_year` is 1979 for *Aliens*, which came out in 1986. 1979 is *Alien*'s year, so it was probably copied at ingestion.
- **"Солярис Solaris":** the Russian and English titles were joined into `title`, and `original_title` is empty.

Both show up as-is in recommendation lists. Fix: a check at ingestion (the release year must match the infobox date; split a non-Latin title into `original_title`), then correct these rows.

## S5: Prompt rules the stand-in found awkward

None of these failed a scenario, but each forced a weaker answer:

1. **Themes:** `<retrieve>` only offers `section="Plot"`, so a "what themes…" question has only the premise to go on when the first sources lack themes material (prompts 005, 010).
2. **Mood words:** `<db>` has no way to express "thoughtful" or "uplifting", so these become a plain genre filter. The lead-in sentence then can't honestly claim the mood.
3. **Choosing between two named movies:** "Recommend only when asked, always with a catalog lookup" clashes with "which of these two should I watch?". The rule should exempt picking between movies already named.
4. **Obvious cast facts:** "Never add from your own knowledge" forced a hedge on "who played Neo?" when the sources only imply it through top billing. This ties to retrieval: cast-to-character lines aren't in the facts.
5. **Duplicate-looking citations:** `[F1][1]` on one fact is renumbered into two plain citations like `[2][3]` in the history.

## Reports checked and dismissed

- **"Identical prompts" (001/002, 006/007):** these are scenarios that start with the same question, and each scenario starts a new session. That's expected.
- **"Follow-up after `<retrieve>` has no history" (016):** `grounding-guard` is a single-turn scenario, so there was no history to carry.
