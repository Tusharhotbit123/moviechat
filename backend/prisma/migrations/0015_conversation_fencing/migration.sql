ALTER TABLE "conversation_states"
ADD COLUMN "fence" BIGINT NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS "movies_title_trgm_idx"
ON "movies" USING gin (lower("title") gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "movie_aliases_alias_trgm_idx"
ON "movie_aliases" USING gin (lower("alias") gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "people_name_trgm_idx"
ON "people" USING gin (lower("name") gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "movies_collection_trgm_idx"
ON "movies" USING gin (lower("collection") gin_trgm_ops)
WHERE "collection" IS NOT NULL;
