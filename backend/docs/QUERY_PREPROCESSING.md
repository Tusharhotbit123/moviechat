# Query Preprocessing Service

Query preprocessing is the first transformation in the MovieChat AI pipeline. It
is deterministic, linear in query length, and has no LLM, neural model,
embedding, retrieval, intent, entity, emotion, stop-word, stemming, lemmatization,
or planning dependency.

## Pipeline contract

Every stateless processor implements:

```ts
interface QueryProcessor {
  readonly name: string;
  process(context: ProcessingContext): ProcessingContext;
}
```

Processors return a new context. `originalQuery` is initialized once and the
pipeline restores it after every processor. The final `CanonicalQuery` contains
`originalQuery`, `normalizedQuery`, `tokens`, `semanticTokens`, `sentences`,
`metadata`, `flags`, and `language`. It never contains internal stage snapshots.

## Fixed execution order

1. Input Validation
2. Unicode Normalizer (NFKC)
3. Whitespace Normalizer
4. Character Normalizer
5. Lowercase Normalizer
6. Contraction Expander
7. Slang Expander
8. Repeated Character Normalizer
9. Repeated Punctuation Normalizer
10. Tokenizer
11. Sentence Splitter
12. Feature Extractor
13. Language Detector

The pipeline execution loop has no routing or conditional branch. Configuration
constructs the processor list before execution. Set
`PREPROCESSING_DISABLED_PROCESSORS` to a comma-separated list of exact processor
names only when a deployment needs to omit modules. Future modules implement
`QueryProcessor` and can be injected through the service method argument.

## Debug API

When `NODE_ENV=development` and `DEBUG_API_ENABLED=true`,
`POST /api/debug/preprocess` accepts `{ "query": "..." }`. It returns the final
canonical result with processor names, stage count, and total execution time.
Intermediate inputs and outputs are never exposed.
