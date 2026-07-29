# MovieChat production readiness report

Generated: 2026-07-28

## Status

**Conditional / not yet approved for production.**

The deterministic regression suite is healthy and the backend has explicit
quality gates, claim-aware grounding, cache-first planning, and a real
`TurnOrchestrator` smoke suite. The production smoke suite still requires a
seeded catalog, Redis/Postgres, retrieval indexes, and configured LLM
credentials. It was not represented as a production pass when those
dependencies were unavailable.

## Resolved issues

- Structural clarification stops unresolved references before extraction.
- Entity and intent propagation regression coverage is present.
- Recommendation requests can fall back to model knowledge without fabricated
  catalog citations.
- The plan cache is checked before the expensive reasoning-planner call.
- Grounding now validates the content of factual sentences against cited
  evidence, rather than validating citation IDs only.
- Invalid citations, movie IDs, and unsupported factual claims fail strict
  factual answer generation.
- Answer composition deduplicates and caps evidence before prompt budgeting.
- Turn telemetry includes planner/retrieval latency, prompt/completion size,
  cache hits, grounding failures, and clarification behavior.
- CI gates now include intent accuracy, entity accuracy, retrieval accuracy,
  grounding accuracy, and planner success.
- The real orchestration smoke suite covers facts, plots, endings,
  recommendations, comparisons, franchises, characters, directors,
  conversation memory, clarification, aliases, typos, mixed intent, and a
  grounding guard.

## Benchmark comparison

| Metric | Audit baseline | Current offline benchmark |
|---|---:|---:|
| Overall | 87.35% | 88.77% |
| Intent accuracy | 52.20% | 62.13% |
| Entity accuracy | 72.65% | 72.65% |
| Retrieval accuracy | 70.78% | 79.31% |
| Recommendation accuracy | — | 94.33% |
| Conversation accuracy | — | 92.59% |
| Grounding accuracy | — | 100.00%* |
| Planner success | — | 100.00% |
| Planner bypass | 61.42% | 75.89% |
| P95 offline latency | — | 2.66 ms |

`*` The offline adapter does not generate factual answers, so this is a
regression-contract score, not proof of live-model grounding quality. Live
grounding is exercised by `pnpm smoke`.

## Remaining risks

- Entity accuracy (72.65%) is below the desired 85% production target.
- Intent accuracy (62.13%) is below the desired 85% production target.
- The catalog does not have first-class persisted studio and character
  relationships for every movie; coverage depends on ingestion completeness.
- Claim grounding is lexical and deliberately conservative. A semantic
  contradiction/NLI evaluator would improve recall, but adding one would be a
  new architectural layer and was outside this hardening phase.
- Production P50/P95/P99, cache hit rate, and token metrics must be captured
  against the deployed providers and populated catalog. Offline timings are not
  representative.

## Production checklist

- [x] Typecheck, lint, and deterministic tests are CI steps.
- [x] Offline quality report and failure artifacts are uploaded by CI.
- [x] Quality gates cover intent, entity, retrieval, grounding, and planner
  success.
- [x] Unsupported factual claims fail strict grounding.
- [x] Real orchestration smoke scenarios exist.
- [ ] Run `pnpm smoke` against the release candidate with production-like data.
- [ ] Reach the configured intent and entity accuracy targets.
- [ ] Confirm P95 latency and cache-hit targets under representative load.
- [ ] Verify dashboards ingest the structured turn logs.
- [ ] Obtain release approval after the above checks pass.
