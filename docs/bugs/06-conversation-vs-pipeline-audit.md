# Bug report 06: Conversation service vs chat pipeline (read-only audit)

**Date:** 2026-11-30 · **Commit:** `66fb3183` · **Files:** `backend/src/services/chat/conversation/conversation.service.ts` (186 lines), `backend/src/services/chat/chat-pipeline.service.ts` (318 lines)

> **Update (2026-11-30):** the conversation service moved out of `chat/` to **`services/user/conversation.service.ts`** (user-oriented services live there), and the Redis turn lock (C8) moved to its own file, `services/user/conversation-turn-lock.ts`. Line numbers below refer to the audited commit. All done except P6 (kept on purpose); C7 was a misread (kept). The pipeline went from 318 to 247 lines.

A read-only audit: what each service is for, and the stale or redundant code in each. No behaviour bugs; this is code that can be removed or simplified. Style rule applied: one class per file, no piles of helper functions or closures.

## What each one does

| | `conversation.service.ts` | `chat-pipeline.service.ts` |
|---|---|---|
| **Job** | The chat **session** | The **brain**: one message → one answer |
| **Does** | Conversation CRUD; Redis lock (one turn per conversation); load history; call the pipeline; save both messages; send SSE events | Preprocess; retrieval; DB facts; prompt; Sarvam; `<retrieve>` second pass; grounding; DB lookup; post-processing |
| **Touches** | HTTP stream, database writes, Redis | Read-only: retrieval, catalog, model |

The split is right. The stale code is inside each file.

## `conversation.service.ts`

| # | Lines | Issue | Why it's stale |
|---|---|---|---|
| C1 | 74, 85 | **Fake progress events.** `status: 'classifying'` is sent before the turn; `status: 'retrieving'` after it. | Nothing classifies any more (the intent stage was removed), and "retrieving" is sent after the whole turn has finished. The admin chat page (`admin/src/pages/ChatPage.tsx:27`) shows "Searching knowledge…" from it. **Done:** one honest `status: 'thinking'` before the turn; the admin chat page shows "Thinking…". |
| C2 | 24 | `ConversationTurnInput` type alias | Nothing imports it. **Done:** removed. |
| C3 | 56–58 | `runTurn` is a one-line pass-through to `ChatPipeline.run` | Kept only because the smoke session, benchmark script and tests call it; they could call the pipeline directly. **Done:** removed; the smoke session, benchmark and tests call `ChatPipeline.run`. |
| C4 | 77–83 | History role mapping (lowercase roles) | The pipeline filters roles again at lines 142–145: the same step in two places. **Done:** the conversation service builds the typed history once; the pipeline's filter is gone. |
| C5 | 98–100, 111–117 | The model is saved twice: `model: "provider:model"` and `metadata.provider` + `metadata.model` | Redundant. With no generation, the model column gets a made-up name, `turn-outcome:<status>`. **Done:** `model` is null when there's no generation; `metadata.provider`/`model` dropped. |
| C6 | 120 | Spreads the pipeline's whole `execution.metadata` into the saved metadata | Fine, but it makes the saved shape depend on the pipeline's internals (see P2). |
| C7 | 125–135 | A second "turn completed" log, with the full user and assistant text | The pipeline already logs "MovieChat turn completed" for every turn (`chat-pipeline.service.ts:112`). **Corrected: not a duplicate, kept.** It feeds the human-readable chat log (`logger/chat-request-log-stream.ts`, tested). The pipeline's own "MovieChat turn completed" log is the redundant one (pipeline cleanup). |
| C8 | 143–185 | The Redis turn lock (~45 lines: acquire, heartbeat, release, polling) | Needed, but a separate concern; one class per file → its own file. **Done:** `services/user/conversation-turn-lock.ts`. |

**After cleanup (2026-11-30):** 116 lines + a 62-line `conversation-turn-lock.ts` (from 186 in one file).

## `chat-pipeline.service.ts`

| # | Lines | Issue | Why it's stale |
|---|---|---|---|
| P1 | 47, 102, 146, 166 | **Helpers and closures:** `traced` (module helper), plus `finish`, `retrieve` and `answerWith` closures inside `run()` | `run()` is ~220 lines of nested functions; hard to read. `finish` is called twice; `retrieve` and `answerWith` exist only for the `<retrieve>` second pass. **Done:** one linear `run()`; the retrieve → prompt → generate step is a single private `answer()` used twice; `finish` removed. |
| P2 | 255–289 | **Old `ExecutionResult` wrapper** (`structuredData`, `documents`, `metadata`) | Left over from the removed architecture. `documents` is duplicated as `TurnOutcome.sources`; `structuredData` only repeats `dbOperation` (also in `metadata`). The interface still declares `evidence?` and `context?` from the removed context-assembly stage, never set. `src/smoke/smoke-session.ts:9,36` still reads `structuredData.movies` and `execution.context/evidence`, which are always empty. **Done:** `TurnOutcome` is `{ status, answer, sources, metadata, generation?, error? }`; `interfaces/execution` and `interfaces/evidence` deleted; smoke session and benchmark updated. |
| P3 | 140, 313 | `execution` is declared outside `try` so `catch` can pass it | It is always `null` when `catch` runs (it's assigned after the last step that can throw). Dead code. **Done:** removed. |
| P4 | 309 | Failure label `CONTEXT_PROMPT_GENERATION_OR_RESPONSE` | There's no context stage any more, and the same `catch` also covers retrieval. **Done:** failure stage `PIPELINE`. |
| P5 | 34 | Failure message "I found relevant information, but the answer service is temporarily unavailable." | Shown for every failure, including when retrieval itself failed. **Done:** "The answer service is temporarily unavailable. Please try again." |
| P6 | 239–241 | `ResponsePostProcessingEngine.process` returns metadata (model, provider, tokens, finish reason) | Thrown away: only `.message` is used. **Kept:** only `.message` is taken; the metadata is cheap and serves the debug endpoint. |
| P7 | 95–100 | The preprocess trace logs `originalQuery` under the label `canonicalQuery` | Mislabelled; only `normalizedQuery` is used downstream. **Done:** traces `normalizedQuery`. |
| P8 | 246–289 | Two mapping blocks build the sources list (cited references + DB rows) and a long metadata object inline | Long and repetitive; with P2 removed, sources and metadata can be built once. **Done:** sources built once; the redundant "MovieChat turn completed" log removed. |

**After cleanup (2026-11-30):** 247 lines (from 318).

## Verification for a cleanup

Behaviour must not change: the 197 unit tests (including `pipeline-trace`, `follow-up`, `db-operation`) and the 92-case smoke set (88/92 at `66fb3183`) should give the same results. `smoke-session.ts` and the admin chat page's status handling need updating alongside C1, C3 and P2.
