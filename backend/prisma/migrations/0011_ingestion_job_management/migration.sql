CREATE TYPE "IngestionJobStatus" AS ENUM (
  'PENDING',
  'RUNNING',
  'PAUSED',
  'COMPLETED',
  'FAILED',
  'CANCELLED'
);

CREATE TYPE "IngestionLogLevel" AS ENUM ('INFO', 'WARN', 'ERROR');

CREATE TABLE "ingestion_jobs" (
  "id" UUID NOT NULL,
  "bull_job_id" VARCHAR(255),
  "status" "IngestionJobStatus" NOT NULL DEFAULT 'PENDING',
  "total_documents" INTEGER NOT NULL DEFAULT 0,
  "processed_documents" INTEGER NOT NULL DEFAULT 0,
  "failed_documents" INTEGER NOT NULL DEFAULT 0,
  "skipped_documents" INTEGER NOT NULL DEFAULT 0,
  "current_document" VARCHAR(600),
  "current_stage" VARCHAR(100),
  "started_at" TIMESTAMP(3),
  "finished_at" TIMESTAMP(3),
  "cancel_requested" BOOLEAN NOT NULL DEFAULT false,
  "paused" BOOLEAN NOT NULL DEFAULT false,
  "error" TEXT,
  "payload" JSONB NOT NULL DEFAULT '{}',
  "result" JSONB,
  "created_by_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ingestion_jobs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ingestion_job_logs" (
  "id" UUID NOT NULL,
  "job_id" UUID NOT NULL,
  "level" "IngestionLogLevel" NOT NULL DEFAULT 'INFO',
  "stage" VARCHAR(100),
  "document" VARCHAR(600),
  "message" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ingestion_job_logs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ingestion_jobs_bull_job_id_key"
ON "ingestion_jobs"("bull_job_id");

CREATE INDEX "ingestion_jobs_status_created_at_idx"
ON "ingestion_jobs"("status", "created_at" DESC);

CREATE INDEX "ingestion_jobs_created_by_id_created_at_idx"
ON "ingestion_jobs"("created_by_id", "created_at" DESC);

CREATE INDEX "ingestion_job_logs_job_id_created_at_idx"
ON "ingestion_job_logs"("job_id", "created_at");

CREATE UNIQUE INDEX "ingestion_jobs_single_active_idx"
ON "ingestion_jobs" ((1))
WHERE "status" IN ('PENDING', 'RUNNING', 'PAUSED');

ALTER TABLE "ingestion_jobs"
ADD CONSTRAINT "ingestion_jobs_created_by_id_fkey"
FOREIGN KEY ("created_by_id") REFERENCES "users"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ingestion_job_logs"
ADD CONSTRAINT "ingestion_job_logs_job_id_fkey"
FOREIGN KEY ("job_id") REFERENCES "ingestion_jobs"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "ingestion_jobs" (
  "id",
  "bull_job_id",
  "status",
  "total_documents",
  "processed_documents",
  "failed_documents",
  "skipped_documents",
  "current_document",
  "current_stage",
  "started_at",
  "finished_at",
  "error",
  "payload",
  "result",
  "created_at",
  "updated_at"
)
SELECT
  "id",
  "bull_job_id",
  CASE "status"
    WHEN 'WAITING' THEN 'PENDING'::"IngestionJobStatus"
    WHEN 'ACTIVE' THEN 'RUNNING'::"IngestionJobStatus"
    WHEN 'PAUSED' THEN 'PAUSED'::"IngestionJobStatus"
    WHEN 'COMPLETED' THEN 'COMPLETED'::"IngestionJobStatus"
    WHEN 'FAILED' THEN 'FAILED'::"IngestionJobStatus"
    WHEN 'DELAYED' THEN 'PENDING'::"IngestionJobStatus"
  END,
  CASE
    WHEN COALESCE("result"->>'total', "payload"->>'totalMovies') ~ '^[0-9]+$'
      THEN COALESCE("result"->>'total', "payload"->>'totalMovies')::INTEGER
    ELSE 0
  END,
  CASE WHEN "result"->>'completed' ~ '^[0-9]+$'
    THEN ("result"->>'completed')::INTEGER ELSE 0 END,
  CASE WHEN "result"->>'failed' ~ '^[0-9]+$'
    THEN ("result"->>'failed')::INTEGER ELSE 0 END,
  CASE WHEN "result"->>'skipped' ~ '^[0-9]+$'
    THEN ("result"->>'skipped')::INTEGER ELSE 0 END,
  "result"->>'currentMovie',
  "result"->>'currentStage',
  "started_at",
  "completed_at",
  "error",
  "payload",
  "result",
  "created_at",
  "updated_at"
FROM "jobs"
WHERE "queue" = 'knowledge-etl'
ON CONFLICT ("id") DO NOTHING;
