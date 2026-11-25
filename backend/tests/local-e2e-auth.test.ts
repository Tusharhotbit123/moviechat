import type { NextFunction, Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  environment: { NODE_ENV: 'test' },
  passportAuthenticate: vi.fn(),
  upsert: vi.fn(),
}));

vi.mock('@/config/env.js', () => ({ env: mocks.environment }));
vi.mock('@/config', () => ({
  env: mocks.environment,
  prisma: { user: { upsert: mocks.upsert } },
}));
vi.mock('passport', () => ({
  default: { authenticate: mocks.passportAuthenticate },
}));

import { authenticate } from '@/middleware/auth/auth.middleware.js';

const response = {} as Response;

beforeEach(() => {
  mocks.environment.NODE_ENV = 'test';
  mocks.upsert.mockReset().mockResolvedValue({
    id: 'local-user',
    email: 'local-e2e@moviechat.invalid',
  });
  mocks.passportAuthenticate
    .mockReset()
    .mockReturnValue((_request: Request, _response: Response, next: NextFunction) =>
      next(),
    );
});

describe('local E2E authentication', () => {
  it('uses a passwordless local user only when explicitly enabled outside production', async () => {
    const request = {
      get: vi.fn().mockReturnValue('true'),
    } as unknown as Request;
    const next = vi.fn();

    await authenticate({ allowLocalE2e: true })(request, response, next);

    expect(mocks.upsert).toHaveBeenCalledOnce();
    expect(request.user).toMatchObject({ id: 'local-user', roles: ['USER'] });
    expect(mocks.passportAuthenticate).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith();
  });

  it('ignores the local header in production and requires the JWT strategy', async () => {
    mocks.environment.NODE_ENV = 'production';
    const request = {
      get: vi.fn().mockReturnValue('true'),
    } as unknown as Request;
    const next = vi.fn();

    await authenticate({ allowLocalE2e: true })(request, response, next);

    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.passportAuthenticate).toHaveBeenCalledWith(
      'jwt',
      { session: false },
      expect.any(Function),
    );
  });
});
