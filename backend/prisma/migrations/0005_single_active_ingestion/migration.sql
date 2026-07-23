CREATE UNIQUE INDEX "jobs_one_active_knowledge_etl"
ON "jobs" ("queue")
WHERE "queue" = 'knowledge-etl'
  AND "status" IN ('WAITING', 'ACTIVE', 'PAUSED', 'DELAYED');
