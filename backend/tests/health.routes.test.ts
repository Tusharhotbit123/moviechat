import request from 'supertest';
import { afterEach, describe, it, vi } from 'vitest';
import { prisma, redis } from '@/config';
import { createApp } from '@/app.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('health routes', () => {
  it('reports process liveness without checking dependencies', async () => {
    await request(createApp()).get('/health/live').expect(200, { status: 'ok' });
  });

  it('reports readiness when PostgreSQL and Redis respond', async () => {
    vi.spyOn(prisma, '$queryRaw').mockResolvedValue([{ value: 1 }]);
    vi.spyOn(redis, 'ping').mockResolvedValue('PONG');

    await request(createApp()).get('/health/ready').expect(200, { status: 'ready' });
  });

  it('reports an unavailable dependency without leaking details', async () => {
    vi.spyOn(prisma, '$queryRaw').mockRejectedValue(new Error('connection failed'));
    vi.spyOn(redis, 'ping').mockResolvedValue('PONG');

    await request(createApp())
      .get('/health/ready')
      .expect(503, { status: 'unavailable' });
  });
});
