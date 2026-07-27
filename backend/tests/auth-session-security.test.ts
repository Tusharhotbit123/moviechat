import passport from 'passport';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UnauthorizedException } from '@/exceptions';
import { AuthRepository } from '@/repositories/auth';
import { AuthService, configurePassport, TokenService } from '@/services/auth';

const claims = {
  sub: 'user-1',
  sid: 'session-1',
  jti: 'token-1',
  family: 'family-1',
  type: 'refresh' as const,
};

const user = {
  id: 'user-1',
  email: 'admin@example.com',
  displayName: 'Admin',
  passwordHash: 'hash',
  isActive: true,
  deletedAt: null,
  roles: [
    {
      role: {
        name: 'ADMIN' as const,
        permissions: [{ permission: { key: 'admin:read' } }],
      },
    },
  ],
};

const storedToken = {
  id: claims.jti,
  userId: user.id,
  sessionId: claims.sid,
  familyId: claims.family,
  tokenHash: 'hash',
  expiresAt: new Date(Date.now() + 60_000),
  usedAt: null,
  revokedAt: null,
  replacedById: null,
  createdAt: new Date(),
  user,
  session: {
    id: claims.sid,
    userId: user.id,
    expiresAt: new Date(Date.now() + 60_000),
    revokedAt: null,
  },
};

afterEach(() => vi.restoreAllMocks());

describe('authentication session security', () => {
  it('revokes the token family and session when a rotated token is reused', async () => {
    vi.spyOn(TokenService, 'verifyRefresh').mockResolvedValue(claims);
    vi.spyOn(AuthRepository, 'findRefreshToken').mockResolvedValue({
      ...storedToken,
      usedAt: new Date(),
    } as never);
    const revoke = vi
      .spyOn(AuthRepository, 'revokeFamilyAndSession')
      .mockResolvedValue([] as never);

    await expect(AuthService.refresh('reused-refresh-token-value')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(revoke).toHaveBeenCalledWith(claims.family, claims.sid);
  });

  it('rejects refresh when the backing session has expired', async () => {
    vi.spyOn(TokenService, 'verifyRefresh').mockResolvedValue(claims);
    vi.spyOn(AuthRepository, 'findRefreshToken').mockResolvedValue({
      ...storedToken,
      session: {
        ...storedToken.session,
        expiresAt: new Date(Date.now() - 1_000),
      },
    } as never);

    await expect(AuthService.refresh('expired-session-refresh-token')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('checks the live session and current database roles for access tokens', async () => {
    vi.spyOn(AuthRepository, 'findUserById').mockResolvedValue(user as never);
    const sessionLookup = vi.spyOn(AuthRepository, 'findSession').mockResolvedValue({
      ...storedToken.session,
      revokedAt: null,
    } as never);
    configurePassport();
    const passportWithStrategies = passport as unknown as {
      _strategy(name: string): {
        _verify(
          value: typeof claims,
          done: (error: unknown, identity: unknown) => void,
        ): Promise<void>;
      };
    };
    const strategy = passportWithStrategies._strategy('jwt');
    const identity = await new Promise<unknown>((resolve, reject) => {
      void strategy._verify(claims, (error, value) =>
        error
          ? reject(error instanceof Error ? error : new Error(String(error)))
          : resolve(value),
      );
    });

    expect(sessionLookup).toHaveBeenCalledWith(claims.sid, claims.sub);
    expect(identity).toMatchObject({
      id: user.id,
      roles: ['ADMIN'],
      permissions: ['admin:read'],
    });
  });

  it('rejects access tokens whose backing session was revoked', async () => {
    vi.spyOn(AuthRepository, 'findUserById').mockResolvedValue(user as never);
    vi.spyOn(AuthRepository, 'findSession').mockResolvedValue({
      ...storedToken.session,
      revokedAt: new Date(),
    } as never);
    configurePassport();
    const passportWithStrategies = passport as unknown as {
      _strategy(name: string): {
        _verify(
          value: typeof claims,
          done: (error: unknown, identity: unknown) => void,
        ): Promise<void>;
      };
    };
    const strategy = passportWithStrategies._strategy('jwt');
    const identity = await new Promise<unknown>((resolve, reject) => {
      void strategy._verify(claims, (error, value) =>
        error
          ? reject(error instanceof Error ? error : new Error(String(error)))
          : resolve(value),
      );
    });

    expect(identity).toBe(false);
  });
});
