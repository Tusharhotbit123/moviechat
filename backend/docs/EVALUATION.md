# MovieChat Evaluation Framework

Run the deterministic, offline quality gate:

```bash
pnpm evaluate:ci
```

This evaluates 535 benchmark scenarios containing 595 turns. The corpus covers
recommendations, factual domains, comparisons, ambiguity, greetings, and
multi-turn context behavior. It does not call a live LLM or external retrieval
provider, making results reproducible in pull requests.

Reports are written to `evaluation-output/`:

- `latest.json`: complete metrics and per-turn results
- `failures.json`: expected/actual values, failing stage, reason, and suggested
  root cause
- `dashboard.md`: current quality, performance percentiles, category failures,
  and regression history
- `history.json`: the latest 100 evaluation runs

Quality thresholds live in `evaluation.thresholds.json`. CI fails when any
configured threshold is missed. Raise thresholds when an improvement becomes
the new baseline; do not lower them without reviewing the failure report.

## Evaluation modes

`DeterministicEvaluationAdapter` evaluates routing, semantic intent, entity and
relationship extraction, constraints, knowledge domains, context resolution,
and planner/composer latency without network access.

`EvaluationRunner` accepts any `EvaluationAdapter`. Provider-backed or recorded
adapters can populate answer claims, citations, recommendations, token usage,
and LLM latency to run the same grounding and recommendation metrics against
full end-to-end responses.
