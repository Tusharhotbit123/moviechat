import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  customType,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
  vector,
} from 'drizzle-orm/pg-core';

/** Postgres full-text vector; filled by the `knowledge_chunks_search_vector_trigger`, never written by the app. */
const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });
const id = () => uuid('id').primaryKey().$defaultFn(() => randomUUID());
const createdAt = () => timestamp('created_at', { precision: 3 }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { precision: 3 }).notNull().$defaultFn(() => new Date()).$onUpdate(() => new Date());

export const DocumentStatus = pgEnum('DocumentStatus', ['PENDING', 'PROCESSING', 'READY', 'FAILED']);
export const IngestionJobStatus = pgEnum('IngestionJobStatus', ['PENDING', 'RUNNING', 'PAUSED', 'COMPLETED', 'FAILED', 'CANCELLED']);
export const IngestionLogLevel = pgEnum('IngestionLogLevel', ['INFO', 'WARN', 'ERROR']);
export const MoviePersonRole = pgEnum('MoviePersonRole', ['DIRECTOR', 'ACTOR', 'WRITER', 'PRODUCER', 'EDITOR', 'COMPOSER', 'CINEMATOGRAPHER']);

export const Movie = pgTable('movies', {
  id: uuid('id').primaryKey().defaultRandom(),
  title: varchar('title', { length: 500 }).notNull(),
  originalTitle: varchar('original_title', { length: 500 }),
  overview: text('overview'),
  releaseDate: date('release_date', { mode: 'date' }),
  releaseYear: integer('release_year'),
  runtimeMinutes: integer('runtime_minutes'),
  language: varchar('language', { length: 120 }),
  country: varchar('country', { length: 120 }),
  certification: varchar('certification', { length: 50 }),
  collection: varchar('collection', { length: 255 }),
  budget: bigint('budget', { mode: 'bigint' }),
  boxOffice: bigint('box_office', { mode: 'bigint' }),
  /** Production companies and studios (Wikidata P272 plus the infobox). */
  companies: text('companies').array().notNull().default(sql`'{}'::text[]`),
  /** Main subjects and themes (Wikidata P921), e.g. time travel, World War II. */
  subjects: text('subjects').array().notNull().default(sql`'{}'::text[]`),
  wikidataId: varchar('wikidata_id', { length: 20 }),
  wikipediaUrl: text('wikipedia_url').notNull(),
  createdAt: createdAt(),
  updatedAt: timestamp('updated_at', { precision: 3 }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (table) => [
  unique('movies_wikipedia_url_key').on(table.wikipediaUrl),
  index('movies_title_idx').on(table.title),
  index('movies_release_year_idx').on(table.releaseYear),
  index('movies_language_idx').on(table.language),
  index('movies_country_idx').on(table.country),
  index('movies_collection_idx').on(table.collection),
  index('movies_title_trgm_idx').using('gin', sql`lower((title)::text) gin_trgm_ops`),
  index('movies_collection_trgm_idx').using('gin', sql`lower((collection)::text) gin_trgm_ops`).where(sql`(collection IS NOT NULL)`),
  index('movies_companies_idx').using('gin', table.companies),
  index('movies_subjects_idx').using('gin', table.subjects),
]);

export const MovieAlias = pgTable('movie_aliases', {
  id: uuid('id').primaryKey().defaultRandom(),
  movieId: uuid('movie_id').notNull(),
  alias: varchar('alias', { length: 500 }).notNull(),
}, (table) => [
  uniqueIndex('movie_aliases_movie_id_alias_key').on(table.movieId, table.alias),
  index('movie_aliases_alias_idx').on(table.alias),
  index('movie_aliases_alias_trgm_idx').using('gin', sql`lower((alias)::text) gin_trgm_ops`),
  foreignKey({ columns: [table.movieId], foreignColumns: [Movie.id], name: 'movie_aliases_movie_id_fkey' })
    .onUpdate('cascade').onDelete('cascade'),
]);

export const Genre = pgTable('genres', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 120 }).notNull(),
}, (table) => [unique('genres_name_key').on(table.name)]);

export const MovieGenre = pgTable('movie_genres', {
  movieId: uuid('movie_id').notNull(),
  genreId: uuid('genre_id').notNull(),
}, (table) => [
  primaryKey({ columns: [table.movieId, table.genreId], name: 'movie_genres_pkey' }),
  index('movie_genres_genre_id_idx').on(table.genreId),
  foreignKey({ columns: [table.movieId], foreignColumns: [Movie.id], name: 'movie_genres_movie_id_fkey' }).onDelete('cascade'),
  foreignKey({ columns: [table.genreId], foreignColumns: [Genre.id], name: 'movie_genres_genre_id_fkey' }).onDelete('cascade'),
]);

export const Person = pgTable('people', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 255 }).notNull(),
  /** lower(unaccent(name)) with spaces collapsed: "Andy García" and "Andy Garcia" are one person. */
  nameKey: varchar('name_key', { length: 255 }).notNull(),
}, (table) => [
  unique('people_name_key_key').on(table.nameKey),
  index('people_name_trgm_idx').using('gin', sql`lower((name)::text) gin_trgm_ops`),
]);

export const MoviePerson = pgTable('movie_people', {
  movieId: uuid('movie_id').notNull(),
  personId: uuid('person_id').notNull(),
  role: MoviePersonRole('role').notNull(),
}, (table) => [
  primaryKey({ columns: [table.movieId, table.personId, table.role], name: 'movie_people_pkey' }),
  index('movie_people_person_id_role_idx').on(table.personId, table.role),
  foreignKey({ columns: [table.movieId], foreignColumns: [Movie.id], name: 'movie_people_movie_id_fkey' }).onDelete('cascade'),
  foreignKey({ columns: [table.personId], foreignColumns: [Person.id], name: 'movie_people_person_id_fkey' }).onDelete('cascade'),
]);

export const Award = pgTable('awards', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 255 }).notNull(),
}, (table) => [unique('awards_name_key').on(table.name)]);

export const MovieAward = pgTable('movie_awards', {
  movieId: uuid('movie_id').notNull(),
  awardId: uuid('award_id').notNull(),
  category: varchar('category', { length: 255 }).notNull(),
  won: boolean('won').notNull().default(false),
}, (table) => [
  primaryKey({ columns: [table.movieId, table.awardId, table.category], name: 'movie_awards_pkey' }),
  index('movie_awards_award_id_idx').on(table.awardId),
  foreignKey({ columns: [table.movieId], foreignColumns: [Movie.id], name: 'movie_awards_movie_id_fkey' }).onDelete('cascade'),
  foreignKey({ columns: [table.awardId], foreignColumns: [Award.id], name: 'movie_awards_award_id_fkey' }).onDelete('cascade'),
]);

export const KnowledgeDocument = pgTable('knowledge_documents', {
  id: id(),
  sourceType: varchar('source_type', { length: 50 }).notNull(),
  sourceUri: text('source_uri').notNull(),
  externalId: varchar('external_id', { length: 255 }),
  title: varchar('title', { length: 500 }).notNull(),
  contentHash: char('content_hash', { length: 64 }).notNull(),
  metadata: jsonb('metadata').notNull().default({}),
  status: DocumentStatus('status').notNull().default('PENDING'),
  error: text('error'),
  movieId: uuid('movie_id'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  uniqueIndex('knowledge_documents_source_type_source_uri_key').on(table.sourceType, table.sourceUri),
  uniqueIndex('knowledge_documents_source_type_source_uri_content_hash_key').on(table.sourceType, table.sourceUri, table.contentHash),
  index('knowledge_documents_status_idx').on(table.status),
  index('knowledge_documents_movie_id_idx').on(table.movieId),
  foreignKey({ columns: [table.movieId], foreignColumns: [Movie.id], name: 'knowledge_documents_movie_id_fkey' }).onDelete('set null'),
]);

export const KnowledgeChunk = pgTable('knowledge_chunks', {
  id: id(),
  documentId: uuid('document_id').notNull(),
  chunkIndex: integer('chunk_index').notNull(),
  content: text('content').notNull(),
  tokenCount: integer('token_count').notNull(),
  metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
  embedding: vector('embedding', { dimensions: 384 }).notNull(),
  searchVector: tsvector('search_vector'),
  createdAt: createdAt(),
}, (table) => [
  uniqueIndex('knowledge_chunks_document_id_chunk_index_key').on(table.documentId, table.chunkIndex),
  index('knowledge_chunks_embedding_hnsw_idx').using('hnsw', table.embedding.op('vector_cosine_ops')),
  index('knowledge_chunks_search_idx').using('gin', table.searchVector),
  foreignKey({ columns: [table.documentId], foreignColumns: [KnowledgeDocument.id], name: 'knowledge_chunks_document_id_fkey' })
    .onUpdate('cascade').onDelete('cascade'),
]);

export const MediaWikiApiCache = pgTable('mediawiki_api_cache', {
  key: char('key', { length: 64 }).primaryKey(),
  response: jsonb('response').notNull(),
  expiresAt: timestamp('expires_at', { precision: 3 }).notNull(),
  updatedAt: updatedAt(),
}, (table) => [index('mediawiki_api_cache_expires_at_idx').on(table.expiresAt)]);

export const IngestionJob = pgTable('ingestion_jobs', {
  id: id(),
  bullJobId: varchar('bull_job_id', { length: 255 }),
  status: IngestionJobStatus('status').notNull().default('PENDING'),
  totalDocuments: integer('total_documents').notNull().default(0),
  processedDocuments: integer('processed_documents').notNull().default(0),
  failedDocuments: integer('failed_documents').notNull().default(0),
  skippedDocuments: integer('skipped_documents').notNull().default(0),
  currentDocument: varchar('current_document', { length: 600 }),
  currentStage: varchar('current_stage', { length: 100 }),
  startedAt: timestamp('started_at', { precision: 3 }),
  finishedAt: timestamp('finished_at', { precision: 3 }),
  cancelRequested: boolean('cancel_requested').notNull().default(false),
  paused: boolean('paused').notNull().default(false),
  error: text('error'),
  payload: jsonb('payload').notNull().default({}),
  result: jsonb('result'),
  createdById: uuid('created_by_id'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  uniqueIndex('ingestion_jobs_bull_job_id_key').on(table.bullJobId),
  index('ingestion_jobs_created_by_id_created_at_idx').on(table.createdById, table.createdAt.desc().nullsFirst()),
  index('ingestion_jobs_status_created_at_idx').on(table.status, table.createdAt.desc().nullsFirst()),
  uniqueIndex('ingestion_jobs_single_active_idx').on(sql`(1)`)
    .where(sql`(status = ANY (ARRAY['PENDING'::"IngestionJobStatus", 'RUNNING'::"IngestionJobStatus", 'PAUSED'::"IngestionJobStatus"]))`),
]);

export const IngestionJobLog = pgTable('ingestion_job_logs', {
  id: id(),
  jobId: uuid('job_id').notNull(),
  level: IngestionLogLevel('level').notNull().default('INFO'),
  stage: varchar('stage', { length: 100 }),
  document: varchar('document', { length: 600 }),
  message: text('message').notNull(),
  createdAt: createdAt(),
}, (table) => [
  index('ingestion_job_logs_job_id_created_at_idx').on(table.jobId, table.createdAt),
  foreignKey({ columns: [table.jobId], foreignColumns: [IngestionJob.id], name: 'ingestion_job_logs_job_id_fkey' })
    .onUpdate('cascade').onDelete('cascade'),
]);
