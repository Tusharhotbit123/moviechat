-- Baseline taken over from Prisma: the full schema of the 13 tables the backend uses. Idempotent, so it is a
-- no-op on the existing database and builds everything on a fresh one.
CREATE EXTENSION IF NOT EXISTS vector;--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
DO $$ BEGIN CREATE TYPE "public"."DocumentStatus" AS ENUM('PENDING', 'PROCESSING', 'READY', 'FAILED'); EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE TYPE "public"."IngestionJobStatus" AS ENUM('PENDING', 'RUNNING', 'PAUSED', 'COMPLETED', 'FAILED', 'CANCELLED'); EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE TYPE "public"."IngestionLogLevel" AS ENUM('INFO', 'WARN', 'ERROR'); EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE TYPE "public"."MoviePersonRole" AS ENUM('DIRECTOR', 'ACTOR', 'WRITER', 'PRODUCER', 'EDITOR', 'COMPOSER', 'CINEMATOGRAPHER'); EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "awards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(255) NOT NULL,
	CONSTRAINT "awards_name_key" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "genres" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(120) NOT NULL,
	CONSTRAINT "genres_name_key" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ingestion_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"bull_job_id" varchar(255),
	"status" "IngestionJobStatus" DEFAULT 'PENDING' NOT NULL,
	"total_documents" integer DEFAULT 0 NOT NULL,
	"processed_documents" integer DEFAULT 0 NOT NULL,
	"failed_documents" integer DEFAULT 0 NOT NULL,
	"skipped_documents" integer DEFAULT 0 NOT NULL,
	"current_document" varchar(600),
	"current_stage" varchar(100),
	"started_at" timestamp (3),
	"finished_at" timestamp (3),
	"cancel_requested" boolean DEFAULT false NOT NULL,
	"paused" boolean DEFAULT false NOT NULL,
	"error" text,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"result" jsonb,
	"created_by_id" uuid,
	"created_at" timestamp (3) DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ingestion_job_logs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"job_id" uuid NOT NULL,
	"level" "IngestionLogLevel" DEFAULT 'INFO' NOT NULL,
	"stage" varchar(100),
	"document" varchar(600),
	"message" text NOT NULL,
	"created_at" timestamp (3) DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "knowledge_chunks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"document_id" uuid NOT NULL,
	"chunk_index" integer NOT NULL,
	"content" text NOT NULL,
	"token_count" integer NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"embedding" vector(384) NOT NULL,
	"search_vector" "tsvector",
	"created_at" timestamp (3) DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "knowledge_documents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"source_type" varchar(50) NOT NULL,
	"source_uri" text NOT NULL,
	"external_id" varchar(255),
	"title" varchar(500) NOT NULL,
	"content_hash" char(64) NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" "DocumentStatus" DEFAULT 'PENDING' NOT NULL,
	"error" text,
	"movie_id" uuid,
	"created_at" timestamp (3) DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mediawiki_api_cache" (
	"key" char(64) PRIMARY KEY NOT NULL,
	"response" jsonb NOT NULL,
	"expires_at" timestamp (3) NOT NULL,
	"updated_at" timestamp (3) NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "movies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" varchar(500) NOT NULL,
	"original_title" varchar(500),
	"overview" text,
	"release_date" date,
	"release_year" integer,
	"runtime_minutes" integer,
	"language" varchar(120),
	"country" varchar(120),
	"certification" varchar(50),
	"collection" varchar(255),
	"budget" bigint,
	"box_office" bigint,
	"wikipedia_url" text NOT NULL,
	"created_at" timestamp (3) DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) DEFAULT now() NOT NULL,
	CONSTRAINT "movies_wikipedia_url_key" UNIQUE("wikipedia_url")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "movie_aliases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"movie_id" uuid NOT NULL,
	"alias" varchar(500) NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "movie_awards" (
	"movie_id" uuid NOT NULL,
	"award_id" uuid NOT NULL,
	"category" varchar(255) NOT NULL,
	"won" boolean DEFAULT false NOT NULL,
	CONSTRAINT "movie_awards_pkey" PRIMARY KEY("movie_id","award_id","category")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "movie_genres" (
	"movie_id" uuid NOT NULL,
	"genre_id" uuid NOT NULL,
	CONSTRAINT "movie_genres_pkey" PRIMARY KEY("movie_id","genre_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "movie_people" (
	"movie_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"role" "MoviePersonRole" NOT NULL,
	CONSTRAINT "movie_people_pkey" PRIMARY KEY("movie_id","person_id","role")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "people" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(255) NOT NULL,
	CONSTRAINT "people_name_key" UNIQUE("name")
);
--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "ingestion_job_logs" ADD CONSTRAINT "ingestion_job_logs_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "public"."ingestion_jobs"("id") ON DELETE cascade ON UPDATE cascade; EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "public"."knowledge_documents"("id") ON DELETE cascade ON UPDATE cascade; EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_movie_id_fkey" FOREIGN KEY ("movie_id") REFERENCES "public"."movies"("id") ON DELETE set null ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "movie_aliases" ADD CONSTRAINT "movie_aliases_movie_id_fkey" FOREIGN KEY ("movie_id") REFERENCES "public"."movies"("id") ON DELETE cascade ON UPDATE cascade; EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "movie_awards" ADD CONSTRAINT "movie_awards_movie_id_fkey" FOREIGN KEY ("movie_id") REFERENCES "public"."movies"("id") ON DELETE cascade ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "movie_awards" ADD CONSTRAINT "movie_awards_award_id_fkey" FOREIGN KEY ("award_id") REFERENCES "public"."awards"("id") ON DELETE cascade ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "movie_genres" ADD CONSTRAINT "movie_genres_movie_id_fkey" FOREIGN KEY ("movie_id") REFERENCES "public"."movies"("id") ON DELETE cascade ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "movie_genres" ADD CONSTRAINT "movie_genres_genre_id_fkey" FOREIGN KEY ("genre_id") REFERENCES "public"."genres"("id") ON DELETE cascade ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "movie_people" ADD CONSTRAINT "movie_people_movie_id_fkey" FOREIGN KEY ("movie_id") REFERENCES "public"."movies"("id") ON DELETE cascade ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "movie_people" ADD CONSTRAINT "movie_people_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ingestion_jobs_bull_job_id_key" ON "ingestion_jobs" USING btree ("bull_job_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ingestion_jobs_created_by_id_created_at_idx" ON "ingestion_jobs" USING btree ("created_by_id","created_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ingestion_jobs_status_created_at_idx" ON "ingestion_jobs" USING btree ("status","created_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ingestion_jobs_single_active_idx" ON "ingestion_jobs" USING btree ((1)) WHERE (status = ANY (ARRAY['PENDING'::"IngestionJobStatus", 'RUNNING'::"IngestionJobStatus", 'PAUSED'::"IngestionJobStatus"]));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ingestion_job_logs_job_id_created_at_idx" ON "ingestion_job_logs" USING btree ("job_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "knowledge_chunks_document_id_chunk_index_key" ON "knowledge_chunks" USING btree ("document_id","chunk_index");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "knowledge_chunks_embedding_hnsw_idx" ON "knowledge_chunks" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "knowledge_chunks_search_idx" ON "knowledge_chunks" USING gin ("search_vector");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "knowledge_documents_source_type_source_uri_key" ON "knowledge_documents" USING btree ("source_type","source_uri");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "knowledge_documents_source_type_source_uri_content_hash_key" ON "knowledge_documents" USING btree ("source_type","source_uri","content_hash");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "knowledge_documents_status_idx" ON "knowledge_documents" USING btree ("status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "knowledge_documents_movie_id_idx" ON "knowledge_documents" USING btree ("movie_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mediawiki_api_cache_expires_at_idx" ON "mediawiki_api_cache" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "movies_title_idx" ON "movies" USING btree ("title");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "movies_release_year_idx" ON "movies" USING btree ("release_year");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "movies_language_idx" ON "movies" USING btree ("language");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "movies_country_idx" ON "movies" USING btree ("country");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "movies_collection_idx" ON "movies" USING btree ("collection");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "movies_title_trgm_idx" ON "movies" USING gin (lower((title)::text) gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "movies_collection_trgm_idx" ON "movies" USING gin (lower((collection)::text) gin_trgm_ops) WHERE (collection IS NOT NULL);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "movie_aliases_movie_id_alias_key" ON "movie_aliases" USING btree ("movie_id","alias");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "movie_aliases_alias_idx" ON "movie_aliases" USING btree ("alias");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "movie_aliases_alias_trgm_idx" ON "movie_aliases" USING gin (lower((alias)::text) gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "movie_awards_award_id_idx" ON "movie_awards" USING btree ("award_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "movie_genres_genre_id_idx" ON "movie_genres" USING btree ("genre_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "movie_people_person_id_role_idx" ON "movie_people" USING btree ("person_id","role");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "people_name_trgm_idx" ON "people" USING gin (lower((name)::text) gin_trgm_ops);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION knowledge_chunks_search_vector_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('english', coalesce(NEW.metadata->>'contextHeader', '')), 'A')
    || setweight(to_tsvector('english', coalesce(NEW.content, '')), 'B');
  RETURN NEW;
END;
$$;--> statement-breakpoint
DROP TRIGGER IF EXISTS knowledge_chunks_search_vector_trigger ON knowledge_chunks;--> statement-breakpoint
CREATE TRIGGER knowledge_chunks_search_vector_trigger BEFORE INSERT OR UPDATE OF content, metadata ON knowledge_chunks
  FOR EACH ROW EXECUTE FUNCTION knowledge_chunks_search_vector_update();--> statement-breakpoint
-- Planner statistics on the embedding-model filter used by every vector search.
CREATE STATISTICS IF NOT EXISTS knowledge_chunks_embedding_model_stats ON ((metadata ->> 'embeddingModel'::text)) FROM knowledge_chunks;
