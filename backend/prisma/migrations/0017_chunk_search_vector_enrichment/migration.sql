-- Make the keyword index title-aware: index each chunk's context header
-- ("Spirited Away (2001) — Infobox": title, year, section) with weight A,
-- ahead of its content (weight B). Many chunks never name their movie in the
-- text (Plot paragraphs start "Dom Cobb and Arthur…"), so a content-only
-- index could not match the title.

CREATE OR REPLACE FUNCTION knowledge_chunks_search_vector_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('english', coalesce(NEW.metadata->>'contextHeader', '')), 'A')
    || setweight(to_tsvector('english', coalesce(NEW.content, '')), 'B');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS knowledge_chunks_search_vector_trigger ON knowledge_chunks;

CREATE TRIGGER knowledge_chunks_search_vector_trigger
BEFORE INSERT OR UPDATE OF content, metadata ON knowledge_chunks
FOR EACH ROW
EXECUTE FUNCTION knowledge_chunks_search_vector_update();

UPDATE knowledge_chunks
SET search_vector =
  setweight(to_tsvector('english', coalesce(metadata->>'contextHeader', '')), 'A')
  || setweight(to_tsvector('english', coalesce(content, '')), 'B');
