-- Keep only the newest version of each source before enforcing stable source identity.
WITH ranked_documents AS (
  SELECT id,
         ROW_NUMBER() OVER (
           PARTITION BY source_type, source_uri
           ORDER BY updated_at DESC, created_at DESC, id DESC
         ) AS version_rank
  FROM knowledge_documents
)
DELETE FROM knowledge_documents
WHERE id IN (SELECT id FROM ranked_documents WHERE version_rank > 1);

ALTER TABLE knowledge_documents
  DROP CONSTRAINT IF EXISTS knowledge_documents_source_type_source_uri_content_hash_key;

CREATE UNIQUE INDEX knowledge_documents_source_type_source_uri_key
  ON knowledge_documents(source_type, source_uri);
