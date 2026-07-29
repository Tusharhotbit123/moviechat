# Context Assembly Engine

The Context Assembly Engine is the fourth independent pipeline stage. It accepts
the canonical query, query analysis, retrieval result, and optional conversation,
statistics, and metadata inputs. It performs no retrieval, rewriting,
summarization, prompt construction, or model inference.

## Execution

1. The source registry removes providers with duplicate names.
2. Providers load their context blocks concurrently.
3. Exact normalized duplicate content is removed.
4. Blocks are stably ordered by priority.
5. The compressor selects whole blocks within the configured token budget.
6. The token estimator reports the size of the selected package.

Content is never truncated or rewritten. Compression only omits complete
low-priority blocks.

Built-in providers are retrieval, conversation, database statistics, and verified
metadata. Additional providers implement `ContextSource` and can be injected into
`ContextAssemblyEngine.assemble` without changing the engine interface.

The public result contains only `blocks`, `estimatedTokens`, `totalBlocks`, and
`processingTimeMs`.

In development with the debug API enabled, `POST /api/debug/context` returns only
the provider names, block count, token estimate, and processing time.
