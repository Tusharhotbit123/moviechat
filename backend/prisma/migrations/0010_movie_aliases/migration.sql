CREATE TABLE "movie_aliases" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "movie_id" UUID NOT NULL,
    "alias" VARCHAR(500) NOT NULL,
    CONSTRAINT "movie_aliases_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "movie_aliases_movie_id_alias_key" ON "movie_aliases"("movie_id", "alias");
CREATE INDEX "movie_aliases_alias_idx" ON "movie_aliases"("alias");
ALTER TABLE "movie_aliases" ADD CONSTRAINT "movie_aliases_movie_id_fkey"
  FOREIGN KEY ("movie_id") REFERENCES "movies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
