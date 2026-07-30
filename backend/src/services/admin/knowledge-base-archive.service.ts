import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream, promises as fs } from 'node:fs';
import { once } from 'node:events';
import path from 'node:path';
import readline from 'node:readline';
import { env } from '@/config/env.js';
import { BadRequestException } from '@/exceptions';
import { KnowledgeBaseTransferService } from './knowledge-base-transfer.service.js';

export const KNOWLEDGE_BASE_TABLES = [
  'movies',
  'movie_aliases',
  'genres',
  'movie_genres',
  'people',
  'movie_people',
  'awards',
  'movie_awards',
  'movie_cache',
  'movie_embeddings',
  'knowledge_documents',
  'knowledge_chunks',
  'mediawiki_api_cache',
] as const;

const KNOWLEDGE_BASE_RESTORE_ORDER = [
  'genres',
  'people',
  'awards',
  'movies',
  'movie_cache',
  'movie_embeddings',
  'mediawiki_api_cache',
  'movie_aliases',
  'movie_genres',
  'movie_people',
  'movie_awards',
  'knowledge_documents',
  'knowledge_chunks',
] as const satisfies readonly (typeof KNOWLEDGE_BASE_TABLES)[number][];

type DatabaseConnection = {
  args: string[];
  environment: NodeJS.ProcessEnv;
};

const databaseConnection = (): DatabaseConnection => {
  const url = new URL(env.DATABASE_URL);
  const database = decodeURIComponent(url.pathname.replace(/^\//u, ''));
  if (!database) throw new Error('DATABASE_URL must contain a database name');

  if (env.KB_TRANSFER_USE_DOCKER_POSTGRES_TOOLS)
    return {
      args: ['--username', decodeURIComponent(url.username), '--dbname', database],
      environment: process.env,
    };

  return {
    args: [
      '--host',
      url.hostname,
      '--port',
      url.port || '5432',
      '--username',
      decodeURIComponent(url.username),
      '--dbname',
      database,
    ],
    environment: {
      ...process.env,
      PGPASSWORD: decodeURIComponent(url.password),
    },
  };
};

const run = async (
  command: string,
  args: string[],
  options: { environment?: NodeJS.ProcessEnv } = {},
): Promise<string> =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: options.environment ?? process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (stdout.length < 1_048_576) stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      if (stderr.length < 65_536) stderr += chunk;
    });
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0) return resolve(stdout);
      const detail = stderr.trim().slice(0, 4000);
      reject(
        new Error(
          `${command} exited with code ${code ?? 'unknown'}${detail ? `: ${detail}` : ''}`,
        ),
      );
    });
  });

const dockerComposeArguments = [
  'compose',
  '-f',
  'docker-compose.yml',
  '-f',
  'docker-compose.dev.yml',
  'exec',
  '-T',
  'postgres',
] as const;

const toolPath = (value: string): string => {
  if (!env.KB_TRANSFER_USE_DOCKER_POSTGRES_TOOLS) return value;
  const storageRoot = KnowledgeBaseTransferService.storageRoot();
  const resolved = path.resolve(value);
  if (resolved === storageRoot) return '/moviechat-kb-transfers';
  if (!resolved.startsWith(`${storageRoot}${path.sep}`)) return value;

  return `/moviechat-kb-transfers/${path.relative(storageRoot, resolved)}`;
};

const runPostgresTool = (
  command: 'pg_dump' | 'pg_restore' | 'psql',
  args: string[],
  options: { environment?: NodeJS.ProcessEnv } = {},
): Promise<string> =>
  env.KB_TRANSFER_USE_DOCKER_POSTGRES_TOOLS
    ? run('docker', [...dockerComposeArguments, command, ...args.map(toolPath)])
    : run(command, args, options);

const makeToolFileReadable = async (filePath: string): Promise<void> => {
  if (!env.KB_TRANSFER_USE_DOCKER_POSTGRES_TOOLS) return;
  await run('docker', [...dockerComposeArguments, 'chmod', '0644', toolPath(filePath)]);
};

const dumpTableArguments = () =>
  KNOWLEDGE_BASE_TABLES.flatMap((table) => ['--table', `public.${table}`]);

const restoreTableArguments = () =>
  KNOWLEDGE_BASE_TABLES.flatMap((table) => ['--table', table]);

const stagingPrefix = (schema: string) => `
CREATE SCHEMA "${schema}";
${KNOWLEDGE_BASE_TABLES.map(
  (table) =>
    `CREATE TABLE "${schema}"."${table}" (LIKE public."${table}" INCLUDING DEFAULTS INCLUDING GENERATED INCLUDING IDENTITY INCLUDING STORAGE INCLUDING COMMENTS);`,
).join('\n')}
`;

const mergeSql = (schema: string) => `
INSERT INTO public.genres (id, name)
SELECT id, name FROM "${schema}".genres ON CONFLICT DO NOTHING;

INSERT INTO public.people (id, name)
SELECT id, name FROM "${schema}".people ON CONFLICT DO NOTHING;

INSERT INTO public.awards (id, name)
SELECT id, name FROM "${schema}".awards ON CONFLICT DO NOTHING;

INSERT INTO public.movies (
  id, title, original_title, overview, release_date, release_year,
  runtime_minutes, language, country, certification, collection, budget,
  box_office, wikipedia_url, created_at, updated_at
)
SELECT
  id, title, original_title, overview, release_date, release_year,
  runtime_minutes, language, country, certification, collection, budget,
  box_office, wikipedia_url, created_at, updated_at
FROM "${schema}".movies
ON CONFLICT DO NOTHING;

INSERT INTO public.movie_cache (
  id, tmdb_id, media_type, title, data, fetched_at, expires_at, updated_at
)
SELECT id, tmdb_id, media_type, title, data, fetched_at, expires_at, updated_at
FROM "${schema}".movie_cache
ON CONFLICT DO NOTHING;

INSERT INTO public.movie_embeddings (
  id, tmdb_id, media_type, content, metadata, embedding, created_at, updated_at
)
SELECT s.id, s.tmdb_id, s.media_type, s.content, s.metadata, s.embedding, s.created_at, s.updated_at
FROM "${schema}".movie_embeddings s
WHERE NOT EXISTS (
  SELECT 1 FROM public.movie_embeddings target
  WHERE target.id = s.id
     OR (
       target.tmdb_id = s.tmdb_id
       AND target.media_type = s.media_type
       AND target.content = s.content
     )
);

INSERT INTO public.mediawiki_api_cache (key, response, expires_at, updated_at)
SELECT key, response, expires_at, updated_at
FROM "${schema}".mediawiki_api_cache
ON CONFLICT DO NOTHING;

INSERT INTO public.movie_aliases (id, movie_id, alias)
SELECT source_alias.id, target_movie.id, source_alias.alias
FROM "${schema}".movie_aliases source_alias
JOIN "${schema}".movies source_movie ON source_movie.id = source_alias.movie_id
JOIN public.movies target_movie ON target_movie.wikipedia_url = source_movie.wikipedia_url
ON CONFLICT DO NOTHING;

INSERT INTO public.movie_genres (movie_id, genre_id)
SELECT target_movie.id, target_genre.id
FROM "${schema}".movie_genres source_link
JOIN "${schema}".movies source_movie ON source_movie.id = source_link.movie_id
JOIN public.movies target_movie ON target_movie.wikipedia_url = source_movie.wikipedia_url
JOIN "${schema}".genres source_genre ON source_genre.id = source_link.genre_id
JOIN public.genres target_genre ON target_genre.name = source_genre.name
ON CONFLICT DO NOTHING;

INSERT INTO public.movie_people (movie_id, person_id, role)
SELECT target_movie.id, target_person.id, source_link.role
FROM "${schema}".movie_people source_link
JOIN "${schema}".movies source_movie ON source_movie.id = source_link.movie_id
JOIN public.movies target_movie ON target_movie.wikipedia_url = source_movie.wikipedia_url
JOIN "${schema}".people source_person ON source_person.id = source_link.person_id
JOIN public.people target_person ON target_person.name = source_person.name
ON CONFLICT DO NOTHING;

INSERT INTO public.movie_awards (movie_id, award_id, category, won)
SELECT target_movie.id, target_award.id, source_link.category, source_link.won
FROM "${schema}".movie_awards source_link
JOIN "${schema}".movies source_movie ON source_movie.id = source_link.movie_id
JOIN public.movies target_movie ON target_movie.wikipedia_url = source_movie.wikipedia_url
JOIN "${schema}".awards source_award ON source_award.id = source_link.award_id
JOIN public.awards target_award ON target_award.name = source_award.name
ON CONFLICT DO NOTHING;

INSERT INTO public.knowledge_documents (
  id, source_type, source_uri, external_id, title, content_hash, metadata,
  status, error, created_at, updated_at, movie_id
)
SELECT
  source_document.id,
  source_document.source_type,
  source_document.source_uri,
  source_document.external_id,
  source_document.title,
  source_document.content_hash,
  source_document.metadata,
  source_document.status,
  source_document.error,
  source_document.created_at,
  source_document.updated_at,
  target_movie.id
FROM "${schema}".knowledge_documents source_document
LEFT JOIN "${schema}".movies source_movie ON source_movie.id = source_document.movie_id
LEFT JOIN public.movies target_movie ON target_movie.wikipedia_url = source_movie.wikipedia_url
ON CONFLICT DO NOTHING;

INSERT INTO public.knowledge_chunks (
  id, document_id, chunk_index, content, token_count, metadata,
  embedding, search_vector, created_at
)
SELECT
  source_chunk.id,
  target_document.id,
  source_chunk.chunk_index,
  source_chunk.content,
  source_chunk.token_count,
  source_chunk.metadata,
  source_chunk.embedding,
  source_chunk.search_vector,
  source_chunk.created_at
FROM "${schema}".knowledge_chunks source_chunk
JOIN "${schema}".knowledge_documents source_document
  ON source_document.id = source_chunk.document_id
JOIN public.knowledge_documents target_document
  ON target_document.source_type = source_document.source_type
 AND target_document.source_uri = source_document.source_uri
ON CONFLICT DO NOTHING;

DROP SCHEMA "${schema}" CASCADE;
`;

const createMergeScript = async (
  restoredSqlPath: string,
  mergedSqlPath: string,
  schema: string,
): Promise<void> => {
  const output = createWriteStream(mergedSqlPath, {
    encoding: 'utf8',
    mode: env.KB_TRANSFER_USE_DOCKER_POSTGRES_TOOLS ? 0o644 : 0o600,
  });
  output.write(stagingPrefix(schema));
  const input = readline.createInterface({
    input: createReadStream(restoredSqlPath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });
  for await (let line of input) {
    if (line.startsWith('COPY public.')) {
      for (const table of KNOWLEDGE_BASE_TABLES) {
        line = line.replace(
          new RegExp(`^COPY public\\."?${table}"?\\b`, 'u'),
          `COPY "${schema}"."${table}"`,
        );
      }
    }
    if (!output.write(`${line}\n`)) await once(output, 'drain');
  }
  output.write(mergeSql(schema));
  output.end();
  await once(output, 'finish');
};

const createReplaceScript = async (
  restoredSqlPath: string,
  replaceSqlPath: string,
  schema: string,
): Promise<void> => {
  const output = createWriteStream(replaceSqlPath, {
    encoding: 'utf8',
    mode: env.KB_TRANSFER_USE_DOCKER_POSTGRES_TOOLS ? 0o644 : 0o600,
  });
  output.write(stagingPrefix(schema));
  const input = readline.createInterface({
    input: createReadStream(restoredSqlPath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });
  for await (let line of input) {
    if (line.startsWith('COPY public.')) {
      for (const table of KNOWLEDGE_BASE_TABLES) {
        line = line.replace(
          new RegExp(`^COPY public\\."?${table}"?\\b`, 'u'),
          `COPY "${schema}"."${table}"`,
        );
      }
    }
    if (!output.write(`${line}\n`)) await once(output, 'drain');
  }
  output.write(
    `TRUNCATE TABLE ${[...KNOWLEDGE_BASE_TABLES]
      .reverse()
      .map((table) => `public."${table}"`)
      .join(', ')} CASCADE;\n`,
  );
  for (const table of KNOWLEDGE_BASE_RESTORE_ORDER)
    output.write(`INSERT INTO public."${table}" SELECT * FROM "${schema}"."${table}";\n`);
  output.write(`DROP SCHEMA "${schema}" CASCADE;\n`);
  output.end();
  await once(output, 'finish');
};

export class KnowledgeBaseArchiveService {
  static async export(transferJobId: string): Promise<void> {
    const job = await KnowledgeBaseTransferService.runtimeRecord(transferJobId);
    if (job.type !== 'EXPORT') throw new BadRequestException('Invalid export job');

    try {
      await KnowledgeBaseTransferService.markRunning(transferJobId, 'preparing_export');
      await fs.mkdir(path.dirname(job.archivePath), { recursive: true, mode: 0o750 });
      const connection = databaseConnection();
      await KnowledgeBaseTransferService.progress(transferJobId, 10, 'exporting_tables');
      await runPostgresTool(
        'pg_dump',
        [
          '--format=custom',
          '--compress=6',
          '--no-owner',
          '--no-privileges',
          '--file',
          job.archivePath,
          ...connection.args,
          ...dumpTableArguments(),
        ],
        { environment: connection.environment },
      );
      await makeToolFileReadable(job.archivePath);
      await KnowledgeBaseTransferService.progress(transferJobId, 90, 'verifying_archive');
      await KnowledgeBaseArchiveService.validateArchive(job.archivePath);
      const [stats, checksum] = await Promise.all([
        fs.stat(job.archivePath),
        KnowledgeBaseTransferService.checksum(job.archivePath),
      ]);
      await KnowledgeBaseTransferService.markCompleted(transferJobId, {
        fileSize: stats.size,
        checksum,
      });
    } catch (error) {
      await fs.rm(job.archivePath, { force: true }).catch(() => undefined);
      await KnowledgeBaseTransferService.markFailed(transferJobId, error);
      throw error;
    }
  }

  static async import(transferJobId: string): Promise<void> {
    const job = await KnowledgeBaseTransferService.runtimeRecord(transferJobId);
    if (job.type !== 'IMPORT' || !job.mode)
      throw new BadRequestException('Invalid import job');

    try {
      await KnowledgeBaseTransferService.markRunning(transferJobId, 'validating_archive');
      await KnowledgeBaseArchiveService.validateArchive(job.archivePath);
      const checksum = await KnowledgeBaseTransferService.checksum(job.archivePath);
      await KnowledgeBaseTransferService.progress(transferJobId, 20, 'restoring_tables');
      if (job.mode === 'REPLACE')
        await KnowledgeBaseArchiveService.replace(job.archivePath);
      else await KnowledgeBaseArchiveService.merge(job.archivePath, transferJobId);
      await KnowledgeBaseTransferService.progress(transferJobId, 95, 'verifying_restore');
      await KnowledgeBaseArchiveService.analyzeTables();
      await KnowledgeBaseTransferService.markCompleted(transferJobId, { checksum });
    } catch (error) {
      await KnowledgeBaseTransferService.markFailed(transferJobId, error);
      throw error;
    } finally {
      await fs.rm(job.archivePath, { force: true }).catch(() => undefined);
    }
  }

  private static async validateArchive(archivePath: string): Promise<void> {
    const stats = await fs.stat(archivePath);
    if (!stats.isFile() || stats.size === 0)
      throw new BadRequestException('The knowledge-base archive is empty');
    const listing = await runPostgresTool('pg_restore', ['--list', archivePath]);
    const hasKnowledgeData = ['movies', 'knowledge_documents', 'knowledge_chunks'].some(
      (table) => listing.includes(`TABLE DATA public ${table}`),
    );
    if (!hasKnowledgeData)
      throw new BadRequestException('The file is not a MovieChat knowledge-base archive');
  }

  private static async replace(archivePath: string): Promise<void> {
    const connection = databaseConnection();
    const directory = path.dirname(archivePath);
    const suffix = path.basename(archivePath).replaceAll(/[^a-z0-9]/giu, '');
    const restoredSqlPath = path.join(directory, `${suffix}.restore.sql`);
    const replaceSqlPath = path.join(directory, `${suffix}.replace.sql`);
    const schema = `kb_replace_${suffix.slice(0, 40)}`;
    try {
      await runPostgresTool('pg_restore', [
        '--data-only',
        '--no-owner',
        '--no-privileges',
        '--file',
        restoredSqlPath,
        ...restoreTableArguments(),
        archivePath,
      ]);
      await makeToolFileReadable(restoredSqlPath);
      await createReplaceScript(restoredSqlPath, replaceSqlPath, schema);
      await runPostgresTool(
        'psql',
        [
          ...connection.args,
          '--set',
          'ON_ERROR_STOP=1',
          '--single-transaction',
          '--file',
          replaceSqlPath,
        ],
        { environment: connection.environment },
      );
    } finally {
      await Promise.all([
        fs.rm(restoredSqlPath, { force: true }),
        fs.rm(replaceSqlPath, { force: true }),
      ]);
    }
  }

  private static async merge(archivePath: string, transferJobId: string): Promise<void> {
    const connection = databaseConnection();
    const directory = path.dirname(archivePath);
    const restoredSqlPath = path.join(directory, `${transferJobId}.restore.sql`);
    const mergedSqlPath = path.join(directory, `${transferJobId}.merge.sql`);
    const schema = `kb_import_${transferJobId.replaceAll('-', '')}`;

    try {
      await runPostgresTool('pg_restore', [
        '--data-only',
        '--no-owner',
        '--no-privileges',
        '--file',
        restoredSqlPath,
        ...restoreTableArguments(),
        archivePath,
      ]);
      await makeToolFileReadable(restoredSqlPath);
      await KnowledgeBaseTransferService.progress(transferJobId, 45, 'staging_import');
      await createMergeScript(restoredSqlPath, mergedSqlPath, schema);
      await KnowledgeBaseTransferService.progress(transferJobId, 70, 'merging_records');
      await runPostgresTool(
        'psql',
        [
          ...connection.args,
          '--set',
          'ON_ERROR_STOP=1',
          '--single-transaction',
          '--file',
          mergedSqlPath,
        ],
        { environment: connection.environment },
      );
    } finally {
      await Promise.all([
        fs.rm(restoredSqlPath, { force: true }),
        fs.rm(mergedSqlPath, { force: true }),
      ]);
    }
  }

  private static async analyzeTables(): Promise<void> {
    const connection = databaseConnection();
    await runPostgresTool(
      'psql',
      [...connection.args, '--set', 'ON_ERROR_STOP=1', '--command', 'ANALYZE;'],
      { environment: connection.environment },
    );
  }
}
