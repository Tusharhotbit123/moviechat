import argon2 from 'argon2';
import { env } from '@/config/env.js';
import { ConflictException, UnauthorizedException } from '@/exceptions';
import { logger } from '@/logger';
import { sha256, uuid } from '@/utils';
import type { LoginDto, RegisterDto } from '@/dto/auth';
import type { AccessClaims, TokenPair } from '@/interfaces/auth';
import { AuthRepository } from '@/repositories/auth';
import { isRefreshTokenAlreadyUsedError } from '@/repositories/auth/auth.repository.js';
import { TokenService } from '@/services/auth/token.service.js';

type RequestMeta = { ipAddress?: string; userAgent?: string };
export class AuthService {
  private static identity(
    user: Awaited<ReturnType<typeof AuthRepository.findUserById>>,
    sessionId: string,
  ): AccessClaims {
    if (!user) throw new UnauthorizedException();
    const roles = user.roles.map((x) => x.role.name);
    const permissions = [
      ...new Set(
        user.roles.flatMap((x) => x.role.permissions.map((p) => p.permission.key)),
      ),
    ];

    return { sub: user.id, sid: sessionId, email: user.email, roles, permissions };
  }

  private static async startSession(
    user: NonNullable<Awaited<ReturnType<typeof AuthRepository.findUserById>>>,
    device: { deviceId: string; deviceName?: string },
    meta: RequestMeta,
  ): Promise<TokenPair> {
    const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
    const session = await AuthRepository.upsertSession({
      userId: user.id,
      ...device,
      ...meta,
      expiresAt,
    });
    await AuthRepository.revokeActiveRefreshTokens(session.id);
    const family = uuid();
    const jti = uuid();
    const pair = await TokenService.issue(
      AuthService.identity(user, session.id),
      { sub: user.id, sid: session.id, jti, family, type: 'refresh' },
      expiresAt,
    );
    await AuthRepository.createRefreshToken({
      id: jti,
      userId: user.id,
      sessionId: session.id,
      familyId: family,
      tokenHash: sha256(pair.refreshToken),
      expiresAt,
    });

    return pair;
  }

  static async register(dto: RegisterDto, meta: RequestMeta) {
    if (await AuthRepository.findUserByEmail(dto.email))
      throw new ConflictException('Email is already registered');
    const user = await AuthRepository.createUser({
      email: dto.email,
      displayName: dto.displayName,
      passwordHash: await argon2.hash(dto.password, { type: argon2.argon2id }),
    });
    const tokens = await AuthService.startSession(
      user,
      {
        deviceId: dto.deviceId,
        ...(dto.deviceName ? { deviceName: dto.deviceName } : {}),
      },
      meta,
    );
    logger.info({ userId: user.id }, 'User registered');

    return { user: AuthService.publicUser(user), tokens };
  }

  static async login(dto: LoginDto, meta: RequestMeta) {
    const user = await AuthRepository.findUserByEmail(dto.email);
    if (
      !user?.passwordHash ||
      !user.isActive ||
      user.deletedAt ||
      !(await argon2.verify(user.passwordHash, dto.password))
    )
      throw new UnauthorizedException('Invalid email or password');
    const tokens = await AuthService.startSession(
      user,
      {
        deviceId: dto.deviceId,
        ...(dto.deviceName ? { deviceName: dto.deviceName } : {}),
      },
      meta,
    );
    logger.info({ userId: user.id }, 'User logged in');

    return { user: AuthService.publicUser(user), tokens };
  }

  static async refresh(rawToken: string): Promise<TokenPair> {
    let claims;
    try {
      claims = await TokenService.verifyRefresh(rawToken);
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }
    const stored = await AuthRepository.findRefreshToken(sha256(rawToken));
    if (
      !stored ||
      stored.id !== claims.jti ||
      stored.revokedAt ||
      stored.session.revokedAt ||
      stored.session.expiresAt <= new Date() ||
      !stored.user.isActive ||
      stored.user.deletedAt ||
      stored.expiresAt <= new Date()
    )
      throw new UnauthorizedException('Refresh token expired or revoked');
    if (stored.usedAt) {
      await AuthRepository.revokeFamilyAndSession(
        stored.familyId,
        stored.sessionId,
      );
      logger.warn(
        { userId: stored.userId, familyId: stored.familyId },
        'Refresh token reuse detected',
      );
      throw new UnauthorizedException('Refresh token reuse detected; session revoked');
    }
    const user = await AuthRepository.findUserById(stored.userId);
    const jti = uuid();
    const pair = await TokenService.issue(
      AuthService.identity(user, stored.sessionId),
      {
        sub: stored.userId,
        sid: stored.sessionId,
        jti,
        family: stored.familyId,
        type: 'refresh',
      },
      stored.expiresAt,
    );
    try {
      await AuthRepository.rotateToken(stored.id, {
        id: jti,
        userId: stored.userId,
        sessionId: stored.sessionId,
        familyId: stored.familyId,
        tokenHash: sha256(pair.refreshToken),
        expiresAt: stored.expiresAt,
      });
    } catch (error) {
      if (!isRefreshTokenAlreadyUsedError(error)) throw error;
      await AuthRepository.revokeFamilyAndSession(
        stored.familyId,
        stored.sessionId,
      );
      logger.warn(
        { userId: stored.userId, familyId: stored.familyId },
        'Concurrent refresh token reuse detected',
      );
      throw new UnauthorizedException(
        'Refresh token reuse detected; session revoked',
      );
    }
    await AuthRepository.touchSession(stored.sessionId);

    return pair;
  }

  static async logout(userId: string, sessionId: string, allDevices: boolean) {
    if (allDevices) await AuthRepository.revokeAllUserSessions(userId);
    else await AuthRepository.revokeSession(sessionId);
  }

  private static publicUser(
    user: NonNullable<Awaited<ReturnType<typeof AuthRepository.findUserById>>>,
  ) {
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      roles: user.roles.map((r) => r.role.name),
    };
  }
}
