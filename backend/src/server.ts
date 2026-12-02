import app from '@/app.js';
import { env } from '@/config';
import { logger } from '@/config/logger';

// server process entry (local and any long-running host; Vercel uses api/index.js instead)
app.listen(env.PORT, () => logger.info({ port: env.PORT }, 'MovieChat API listening'));
