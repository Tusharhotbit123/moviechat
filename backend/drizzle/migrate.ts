import { config } from 'dotenv';

// Local settings; in production the host provides the environment and this file doesn't exist.
config({ path: '.env.local', quiet: true });
import path from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

const pool = new pg.Pool({ connectionString: (process.env.DATABASE_URL ?? '').replace(/[?&]schema=[^&]*/u, ''), max: 1 });
/** Resolved from the backend folder, so it works from `drizzle/migrate.ts` (dev) and `dist/drizzle/migrate.js` (build). */
const folder = path.resolve('drizzle/migrations');

await migrate(drizzle(pool), { migrationsFolder: folder });
await pool.end();
console.log(`Migrations applied from ${folder}`);
