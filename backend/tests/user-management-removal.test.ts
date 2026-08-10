import request from 'supertest';
import type { RequestHandler } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '@/app.js';
import { openApiDocument } from '@/routes/openapi.js';

vi.mock('@/middleware/auth', () => {
  const allowRequest = (): RequestHandler => (_request, _response, next) => next();

  return {
    authenticate: allowRequest,
    authorize: allowRequest,
  };
});

describe('user-management removal', () => {
  it('does not register the retired self-service endpoints', async () => {
    const app = createApp();

    const profileResponse = await request(app).get('/api/v1/users/me');
    const updateResponse = await request(app).patch('/api/v1/users/me').send({});
    const sessionsResponse = await request(app).get('/api/v1/users/me/sessions');

    expect(profileResponse.status).toBe(404);
    expect(updateResponse.status).toBe(404);
    expect(sessionsResponse.status).toBe(404);
  });

  it('keeps authentication routes mounted', async () => {
    const app = createApp();

    const registerResponse = await request(app).post('/api/v1/auth/register').send({});
    const loginResponse = await request(app).post('/api/v1/auth/login').send({});
    const refreshResponse = await request(app).post('/api/v1/auth/refresh').send({});

    expect(registerResponse.status).toBe(422);
    expect(loginResponse.status).toBe(422);
    expect(refreshResponse.status).toBe(422);
  });

  it('does not advertise the removed profile endpoint', () => {
    expect(openApiDocument.paths).not.toHaveProperty('/users/me');
  });
});
