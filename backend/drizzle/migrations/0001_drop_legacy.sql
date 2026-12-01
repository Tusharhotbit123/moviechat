-- Tables and enums left over from the old app (auth, conversations, generic jobs, knowledge-base transfers, audit,
-- TMDB cache, movie-level embeddings) and Prisma's own migration table. Nothing in the backend uses them.
DROP TABLE IF EXISTS
  "audit_logs",
  "conversation_states",
  "messages",
  "conversations",
  "refresh_tokens",
  "sessions",
  "user_roles",
  "role_permissions",
  "permissions",
  "roles",
  "users",
  "jobs",
  "knowledge_base_transfer_jobs",
  "movie_cache",
  "movie_embeddings",
  "_prisma_migrations"
  CASCADE;--> statement-breakpoint
DROP TYPE IF EXISTS
  "ConversationStatus",
  "JobStatus",
  "KnowledgeBaseImportMode",
  "KnowledgeBaseTransferStatus",
  "KnowledgeBaseTransferType",
  "MessageRole",
  "MovieMediaType",
  "RoleName";
