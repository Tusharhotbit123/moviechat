import { config } from 'dotenv';

// Local settings; in production the host provides the environment and this file doesn't exist.
config({ path: '.env.local', quiet: true });
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './drizzle/schema.ts',
  out: './drizzle/migrations',
  dbCredentials: { url: (process.env.DATABASE_URL ?? '').replace(/[?&]schema=[^&]*/u, '') },
});
