import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '@/app.js';

describe('consolidated conversation HTTP routes', () => {
  it('keeps the conversation CRUD route protected and registered', async () => {
    const response = await request(createApp()).get('/api/v1/conversations');

    expect(response.status).toBe(401);
  });

  it('keeps the chat stream route protected and registered', async () => {
    const response = await request(createApp()).post(
      '/api/v1/chat/00000000-0000-4000-8000-000000000000/stream',
    );

    expect(response.status).toBe(401);
  });
});
