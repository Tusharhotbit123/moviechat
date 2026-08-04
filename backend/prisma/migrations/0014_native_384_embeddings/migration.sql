DROP INDEX IF EXISTS knowledge_chunks_embedding_hnsw_idx;
DROP INDEX IF EXISTS movie_embeddings_embedding_hnsw_idx;

ALTER TABLE knowledge_chunks
  ALTER COLUMN embedding TYPE vector(384)
  USING subvector(embedding, 1, 384)::vector(384);

ALTER TABLE movie_embeddings
  ALTER COLUMN embedding TYPE vector(384)
  USING subvector(embedding, 1, 384)::vector(384);

CREATE INDEX knowledge_chunks_embedding_hnsw_idx
  ON knowledge_chunks USING hnsw (embedding vector_cosine_ops);

CREATE INDEX movie_embeddings_embedding_hnsw_idx
  ON movie_embeddings USING hnsw (embedding vector_cosine_ops);
