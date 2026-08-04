# Embedding strategy

MovieChat uses `Xenova/all-MiniLM-L6-v2` through Transformers.js. The model
produces normalized 384-dimensional vectors, which are stored directly in
PostgreSQL `vector(384)` columns.

## Decision

Two approaches were evaluated:

| Option | Retrieval quality | Storage | Inference latency | Complexity |
| --- | --- | --- | --- | --- |
| Native 384 dimensions | Preserves the existing MiniLM semantic space exactly | 1,540 bytes per stored vector | Keeps the existing small local model | Schema migration and re-index only |
| Native 1536-dimensional model | Could change quality, but requires a separate evaluation before it can be considered an improvement | Approximately four times the vector payload | A larger model would generally require more compute and memory | New model distribution, validation, re-indexing, and tuning |

Native 384 dimensions were selected. The previous 1,152 trailing zeros did not
change cosine similarity, so they provided no retrieval benefit. Removing them
reduces vector payload storage by 75% without changing the embedding model.

The embedding service now rejects any model output whose dimensions differ
from `EMBEDDING_DIMENSIONS`. It never pads or truncates vectors.

## Migration and re-indexing

Apply migrations, then regenerate embeddings:

```bash
pnpm prisma:deploy
pnpm embeddings:reindex
```

The re-index command updates chunks in bounded batches, records the model and
dimension fingerprint in metadata, updates document metadata, and rebuilds the
HNSW indexes. Its batch size can be adjusted:

```bash
pnpm embeddings:reindex -- --batch-size=128
```

## Retrieval benchmark

Run the fixed semantic retrieval benchmark with:

```bash
pnpm benchmark:retrieval
```

On the local 21,433-chunk catalog, the migration produced:

| Metric | Padded 1536 | Native 384 |
| --- | ---: | ---: |
| Recall@1 | 85.7% | 85.7% |
| Recall@3 | 100% | 100% |
| Recall@5 | 100% | 100% |
| Mean reciprocal rank | 0.9048 | 0.9048 |
| Mean embedding latency | 2.40 ms | 2.29 ms |
| Mean semantic SQL latency | 423.65 ms | 339.98 ms |

The quality metrics are unchanged. Mean semantic-search latency improved by
approximately 19.7% in this run. Individual timings remain hardware- and
catalog-dependent.
