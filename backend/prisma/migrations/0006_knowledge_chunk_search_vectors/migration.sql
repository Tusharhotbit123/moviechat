CREATE OR REPLACE FUNCTION knowledge_chunks_search_vector_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.search_vector := to_tsvector('english', coalesce(NEW.content, ''));
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS knowledge_chunks_search_vector_trigger ON knowledge_chunks;

CREATE TRIGGER knowledge_chunks_search_vector_trigger
BEFORE INSERT OR UPDATE OF content ON knowledge_chunks
FOR EACH ROW
EXECUTE FUNCTION knowledge_chunks_search_vector_update();

UPDATE knowledge_chunks
SET search_vector = to_tsvector('english', coalesce(content, ''))
WHERE search_vector IS NULL;

CREATE INDEX IF NOT EXISTS knowledge_chunks_search_idx
ON knowledge_chunks USING gin (search_vector);

CREATE INDEX IF NOT EXISTS knowledge_chunks_embedding_hnsw_idx
ON knowledge_chunks USING hnsw (embedding vector_cosine_ops);
