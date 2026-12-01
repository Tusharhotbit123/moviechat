import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from '@drizzle/schema.js';
import { env } from '@/config/env.js';
import { logger } from '@/config/logger';

const pool = new pg.Pool({ connectionString: env.DATABASE_URL.replace(/[?&]schema=[^&]*/u, ''), max: 10 });

export const db = drizzle(pool, { schema });

export type Database = typeof db;
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export async function connectDatabase(): Promise<void> {

  await pool.query('select 1');
  logger.info('Database connected');

}

export async function disconnectDatabase(): Promise<void> {

  await pool.end();

}
