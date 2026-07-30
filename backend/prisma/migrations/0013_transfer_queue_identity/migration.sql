ALTER TABLE "knowledge_base_transfer_jobs"
ADD COLUMN "bull_job_id" VARCHAR(255);

CREATE UNIQUE INDEX "knowledge_base_transfer_jobs_bull_job_id_key"
ON "knowledge_base_transfer_jobs"("bull_job_id");
