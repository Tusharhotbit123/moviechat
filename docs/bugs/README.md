# Bug reports

Numbered in the order they were written. Each one traces every smoke-test failure of one run to its root cause; the score is the smoke-set result at the time.

| # | Report | Pipeline at the time | Smoke | IDs |
|---|---|---|---|---|
| 01 | [Linker and resolver pipeline](01-linker-and-resolver-pipeline-70pct.md) | entity linker + rule-based resolver + JSON-block grounding | 66/94 (70%) | ①–⑥ |
| 02 | [Unscoped retrieval](02-unscoped-retrieval-71pct.md) | linker and resolver removed, retrieval unscoped | 67/94 (71%) | R1–R5 |
| 03 | [After the retrieval rebuild](03-retrieval-rebuild-81pct.md) | entity match + semantic → BM25, DB facts and lookups | 76/94 (81%) | B1–B6 |
| 04 | [Follow-ups and lookups](04-follow-ups-and-lookups-84pct.md) | + Wikipedia genres, scorer fixes | 79/94 (84%) | D1–D5 |
| 05 | [Model instruction-following, with target services](05-model-instruction-following-89pct.md) | + model-decided follow-ups, typo guard, few-shots | 82/92 (89%) → 88/92 (96%) with reasoning on | E1–E5 |
| 06 | [Conversation service vs chat pipeline](06-conversation-vs-pipeline-audit.md) | read-only code audit at `66fb3183` (stale and redundant code) | — | C1–C8, P1–P8 |
| 07 | [Batch 1 failures](07-batch-01-failures-87pct.md) | benchmark batch 1 (756 cases), 146 lost to Sarvam credits | 533/610 valid (87%) | F1–F6 |
| 08 | [Agent walk-through of 100 cases](08-agent-walkthrough-95pct.md) | retrieval + prompt read by Claude as the model, no live LLM (`dd2ee293`) | 95/100 by judgment; live run pending | W1–W6 |
| 09 | [Sarvam vs. a Claude stand-in](09-sarvam-vs-agent-smoke-85pct.md) | Sarvam `sarvam-105b` back as the answer model; same prompts answered by Claude (`64ee8041`) | 17/20 Sarvam, 18/20 Claude | S1–S5 |
| 10 | [Batch 1 with Claude as the model](10-batch-01-agent-run-94pct.md) | first 512 of 756 batch-1 cases, real pipeline, Claude agents answering (`64ee8041`) | 482/512 (94.1%); ~11 real failures | B1–B7 |
| 11 | [Gap batch with Claude as the model](11-gaps-01-agent-run-91pct.md) | 500 cases for the 59 uncovered categories, real pipeline, 4 Claude agents answering (backend `64ee8041`) | 400/440 scored (90.9%), 60 pool-only skipped; 34 real failures | G1–G10 |

Old copies of removed code are in [`archive/`](archive/).
