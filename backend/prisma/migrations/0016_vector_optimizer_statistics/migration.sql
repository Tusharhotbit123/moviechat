-- PostgreSQL otherwise severely underestimates the current embedding-model
-- predicate and chooses a full vector sort instead of the HNSW index.
CREATE STATISTICS IF NOT EXISTS knowledge_chunks_embedding_model_stats
ON ((metadata->>'embeddingModel'))
FROM knowledge_chunks;

ANALYZE knowledge_chunks;
