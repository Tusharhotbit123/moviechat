CREATE TYPE "KnowledgeBaseTransferType" AS ENUM ('EXPORT', 'IMPORT');
CREATE TYPE "KnowledgeBaseImportMode" AS ENUM ('REPLACE', 'MERGE');
CREATE TYPE "KnowledgeBaseTransferStatus" AS ENUM (
  'PENDING',
  'RUNNING',
  'COMPLETED',
  'FAILED'
);

CREATE TABLE "knowledge_base_transfer_jobs" (
  "id" UUID NOT NULL,
  "type" "KnowledgeBaseTransferType" NOT NULL,
  "mode" "KnowledgeBaseImportMode",
  "status" "KnowledgeBaseTransferStatus" NOT NULL DEFAULT 'PENDING',
  "progress" INTEGER NOT NULL DEFAULT 0,
  "current_stage" VARCHAR(100),
  "file_name" VARCHAR(255) NOT NULL,
  "archive_path" TEXT NOT NULL,
  "file_size" BIGINT,
  "checksum" CHAR(64),
  "error" TEXT,
  "started_at" TIMESTAMP(3),
  "finished_at" TIMESTAMP(3),
  "created_by_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "knowledge_base_transfer_jobs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "knowledge_base_transfer_jobs_status_created_at_idx"
ON "knowledge_base_transfer_jobs"("status", "created_at" DESC);

CREATE INDEX "knowledge_base_transfer_jobs_created_by_id_created_at_idx"
ON "knowledge_base_transfer_jobs"("created_by_id", "created_at" DESC);

CREATE UNIQUE INDEX "knowledge_base_transfer_jobs_single_active_idx"
ON "knowledge_base_transfer_jobs" ((1))
WHERE "status" IN ('PENDING', 'RUNNING');

ALTER TABLE "knowledge_base_transfer_jobs"
ADD CONSTRAINT "knowledge_base_transfer_jobs_created_by_id_fkey"
FOREIGN KEY ("created_by_id") REFERENCES "users"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
