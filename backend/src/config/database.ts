import { PrismaClient } from '@prisma/client';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { env } from '@/config/env.js';
import { logger } from '@/config/logger';

export const prisma = new PrismaClient({
  log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
});

const pool = new pg.Pool({ connectionString: env.DATABASE_URL.replace(/[?&]schema=[^&]*/u, ''), max: 5 });

export const db = drizzle(pool);

export async function connectDatabase(): Promise<void> {

  await prisma.$connect();
  logger.info('Database connected');

}

export async function disconnectDatabase(): Promise<void> {

  await Promise.all([prisma.$disconnect(), pool.end()]);

}
