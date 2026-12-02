-- Catalog enrichment (bug report 11, G2–G4): studios and themes from Wikidata, the film's Wikidata id, and one row per
-- person regardless of accents ("Andy García" and "Andy Garcia" were two people with different films).
CREATE EXTENSION IF NOT EXISTS unaccent;--> statement-breakpoint
ALTER TABLE "movies"
  ADD COLUMN "companies" text[] DEFAULT '{}'::text[] NOT NULL,
  ADD COLUMN "subjects" text[] DEFAULT '{}'::text[] NOT NULL,
  ADD COLUMN "wikidata_id" varchar(20);--> statement-breakpoint
CREATE INDEX "movies_companies_idx" ON "movies" USING gin ("companies");--> statement-breakpoint
CREATE INDEX "movies_subjects_idx" ON "movies" USING gin ("subjects");--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "name_key" varchar(255);--> statement-breakpoint
UPDATE "people" SET "name_key" = lower(regexp_replace(trim(unaccent("name")), '\s+', ' ', 'g'));--> statement-breakpoint
-- Merge duplicates into one keeper per key, preferring the accented spelling (as Wikipedia writes the name).
CREATE TEMP TABLE "person_merge" AS
  SELECT "id", first_value("id") OVER (PARTITION BY "name_key" ORDER BY ("name" <> unaccent("name")) DESC, "name") AS "keeper"
  FROM "people";--> statement-breakpoint
INSERT INTO "movie_people" ("movie_id", "person_id", "role")
  SELECT mp."movie_id", m."keeper", mp."role"
  FROM "movie_people" mp JOIN "person_merge" m ON m."id" = mp."person_id"
  WHERE m."id" <> m."keeper"
  ON CONFLICT DO NOTHING;--> statement-breakpoint
DELETE FROM "people" WHERE "id" IN (SELECT "id" FROM "person_merge" WHERE "id" <> "keeper");--> statement-breakpoint
DROP TABLE "person_merge";--> statement-breakpoint
ALTER TABLE "people" ALTER COLUMN "name_key" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "people" DROP CONSTRAINT "people_name_key";--> statement-breakpoint
ALTER TABLE "people" ADD CONSTRAINT "people_name_key_key" UNIQUE("name_key");
