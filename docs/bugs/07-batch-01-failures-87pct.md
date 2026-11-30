# Bug report 07: Batch 1 failures

**Date:** 2026-11-30 · **Commit:** `bc106944` (+ uncommitted 120 s Sarvam timeout) · **Run:** `backend/evaluation-output/question-tests/batch-01-2026-11-30T10-08-54-809Z`

**Score:** 533/756 raw (70.5%). Sarvam ran out of credits partway through (HTTP 402), so 146 turns failed. **On the 610 valid turns: 533/610 (87.4%).** This report covers the 77 real failures. Nothing has been fixed yet.

## F1: "Not found" although the movie matched (biggest)

Of today's "I couldn't find that" replies, 73 had the movie matched and retrieval marked relevant. Only 1 was rejected by grounding. There are two causes.

**F1a: retrieval picks the wrong sections.** BM25 favours any chunk that mentions the title, and the type of question doesn't steer which sections get picked.

| Question | Chunks retrieved | Missing |
|---|---|---|
| How does Dangal end? | China, box office, controversies, release | Plot |
| Where was Goodfellas filmed? | Lead, Accolades, Legacy, Development | Filming |
| Who voiced Remy in Ratatouille? | One Voice cast chunk (the wrong part), Plot | The Remy line |
| Who distributed Parasite? | Development, themes, critical response | Infobox / release |

**F1b: the model refuses although the evidence is there.**
- "Give me a short summary of WALL-E" got 4 Plot chunks and still said not found.
- "Compare Casablanca and Interstellar" and similar K1 comparisons had DB facts for both movies and still refused.

Likely cause: prompt rule 4 ("if the information does not answer the question, reply only…") makes the model refuse when the evidence is only partial.

Also affected: D2/D3 ending and conflict questions, A6 summaries, E1/E2 filming and production questions.

## F2: Follow-ups are history-blind (group M, 20 failures)

- "Which one is longer?", "What else has that actor been in?" and "What else has that director made?" mostly get "not found".
- Retrieval only sees the current message. The history-aware retrieval work (being planned) covers this.

## F3: Facts missing from the prompt

The DB facts have no:
- distributor or studio (B4: Parasite, It, RRR);
- character names for voice roles (B9/B10: Remy, Haku, Totoro);
- native-script original title (A7: Dangal → "Dangal");
- award nominations (G5: "Was X nominated for Best Picture?").

## F4: Lists and person lookups

- When the question names a role instead of a person ("director of Star Wars", "Other movies with Frank Sinatra"), the lookup comes back empty.
- "Which films did David Fincher direct?" was answered from chunks instead of a `filmography` lookup, so Fight Club was missing.
- The genre data is noisy: "musical" returns King Kong and Back to the Future.

## F5: "No spoilers please" derails the turn (M12)

The model answers the instruction ("I'll keep it spoiler-free") and ignores the next question.

## F6: Probably scorer strictness, not real failures

- "three" vs `3` (G4).
- "May 13, 2016" vs `2016-05-13` (A2).
- Long cast lists (B7): the expected names may be further down the reply.

## Observability

When Sarvam fails and the Groq fallback also fails, only the last error (Groq 429) is recorded, which hid Sarvam's 402 "No credits available".

## Fixes (2026-11-30)

Answer model is now Cloudflare Workers AI `@cf/openai/gpt-oss-120b` (Sarvam out of credits). F2 (in development) and F3 (data enrichment) were skipped on purpose.

| # | Root cause | Fix |
|---|---|---|
| F1 | 104 chunks held only `[ edit \| edit source ]` (the chunker stripped `[ edit ]` but not this marker) and 31 were the table of contents. Both embed as just "Dangal (2016) — Release", so they won the semantic rank for any question about the movie. | Chunks deleted. The chunker strips the marker and skips "Contents", so neither comes back. |
| F1 | MiniLM matches the movie's name, not the question. Plot chunks never repeat the title, so the ending ranked 55th of 73. Infobox and Lead embed badly and entered the pool with score 0. | Rerank fuses BM25 with the semantic rank and drops the movie's own title words from the keyword query. Each matched movie's infobox and first lead chunk are pinned. The model can ask for a whole section: `<retrieve movie="…" section="Plot"/>`. |
| F1 | Prompt rule 4 refused on partial evidence. | Rule 4: answer with what is there; summaries and comparisons use facts and sources. |
| F1 | gpt-oss cites as `【4】`, so grounding saw uncited facts and discarded the answer. | `CitationNormalizer` maps `【4】` / `【4†L1】` to `[4]`. |
| F5 | Rule 5 called an instruction "small talk", and the model kept that on the next turn. | Rule 5: an earlier instruction applies to later answers (no spoilers = premise, no ending). |
| F6 | The scorer missed "three" vs `3`, and a date whose year was said apart from the day. | Scorer accepts number words up to 12 and split dates. Endgame's missing Mark Ruffalo is a data gap (F3), not the scorer. |

**Sample (10 batch-1 failures plus 1 control):** 11/11 on gpt-oss-120b. Covered: Dangal and Top Gun endings, WALL-E summary, Casablanca vs Interstellar, Goodfellas filming, Remy's voice, Parasite's distributor, no-spoilers Jurassic Park, Godfather Oscars, Train to Busan date, Inception year.

**New data bug found:** Casablanca's budget is stored as 878,000,000,000 (should be 878,000), so the reply says "$878 billion". Belongs with F3.
