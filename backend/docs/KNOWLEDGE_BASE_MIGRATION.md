# Knowledge-base migration

The admin **KB migration** page moves indexed movie knowledge between MovieChat
installations without rerunning Wikipedia ingestion or embedding generation.

## What an archive contains

MovieChat uses PostgreSQL's native custom archive format. Exports contain only:

- movie catalog data, aliases, genres, people, and awards;
- cached movie and MediaWiki metadata;
- knowledge documents and chunks;
- pgvector movie and chunk embeddings;
- the indexes, triggers, constraints, and relationships for those tables.

Users, passwords, roles, sessions, conversations, admin logs, ETL job history,
and application configuration are never selected by the export.

## Export

Open **Admin → KB migration** and select **Export knowledge base**. The worker
runs `pg_dump` against a consistent database snapshot. When the job reaches
`COMPLETED`, download the `.dump` file from transfer history.

The archive is stored in the `kb_transfers` Docker volume until it is
downloaded. Treat it as application data and include that volume in normal VPS
backup policy if exports must survive host replacement.

## Import modes

Drop a MovieChat `.dump` or `.backup` file on the import area.

- **Merge** stages the archive in a temporary PostgreSQL schema, maps related
  movies, genres, people, awards, and documents to their existing identities,
  and skips duplicate rows.
- **Replace** atomically truncates and restores only knowledge-base tables. If
  restoration fails, PostgreSQL rolls the entire transaction back.

Replace does not alter users, sessions, conversations, roles, admin data, or
ETL history. Imports cannot start while ingestion is active, and ingestion
cannot start during an import.

## Operational notes

- Only one export or import runs at a time.
- The worker performs the database operation; the API only accepts uploads,
  reports status, and serves completed downloads.
- During `pnpm dev`, the API and worker run on the host while PostgreSQL and
  Redis remain development services. The worker uses PostgreSQL 17's tools
  inside the database service, avoiding host client-version mismatches.
- PostgreSQL credentials are passed to native tools through process
  environment, never command-line logs.
- Uploaded archives are restored with an explicit table allowlist.
- Uploaded import files are removed after processing; completed export files
  remain available for download.
- API and worker share `/app/backend/storage/kb-transfers` through a named
  Compose volume.
