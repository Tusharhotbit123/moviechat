# Testing and evaluation

Use three levels of validation.

## 1. Code checks

```bash
pnpm typecheck
pnpm lint
pnpm test
```

These commands check strict TypeScript, code rules, unit tests, integration
tests, route tests, and architecture boundaries.

## 2. Offline quality gate

```bash
pnpm evaluate:ci
```

The deterministic benchmark covers intent, entities, constraints, retrieval
routing, recommendations, greetings, ambiguity, and multi-turn context. It does
not call a live LLM or retrieval provider, so results are repeatable in CI.

Reports are written to the ignored `evaluation-output/` directory:

- `latest.json` contains metrics and per-turn results.
- `failures.json` explains failed expectations.
- `dashboard.md` gives a readable summary.
- `history.json` keeps recent runs.

Thresholds live in `evaluation.thresholds.json`. Raise a threshold when an
improvement becomes the new baseline. Do not lower one without reviewing the
failures.

## 3. Live smoke test

```bash
pnpm smoke
```

This runs representative conversations through the real configured pipeline.
It requires PostgreSQL, Redis, local analysis models, catalog data, and the
selected LLM provider.

Offline evaluation protects deterministic behavior. The smoke test checks that
the assembled runtime system actually works.
