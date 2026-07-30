import { disconnectDatabase, prisma, redis } from '@/config';

try {
  await Promise.all([prisma.$queryRaw`SELECT 1`, redis.ping()]);
} catch (error) {
  process.stderr.write(
    `Worker health check failed: ${
      error instanceof Error ? error.message : String(error)
    }\n`,
  );
  process.exitCode = 1;
} finally {
  await Promise.allSettled([disconnectDatabase(), redis.quit()]);
}
