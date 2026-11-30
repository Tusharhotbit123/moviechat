import { SignJWT, jwtVerify } from 'jose';
import { env } from '@/config/env.js';
import type { AccessClaims, RefreshClaims, TokenPair } from '@/interfaces/auth';

const accessKey = new TextEncoder().encode(env.JWT_ACCESS_SECRET);
const refreshKey = new TextEncoder().encode(env.JWT_REFRESH_SECRET);

export class TokenService {
  static async issue(
    access: AccessClaims,
    refresh: RefreshClaims,
    refreshExpiresAt: Date,
  ): Promise<TokenPair> {
    const accessTokenTtl =
      env.NODE_ENV === 'development' &&
      access.roles.some((role) => role === 'ADMIN' || role === 'SUPER_ADMIN')
        ? env.DEVELOPMENT_ADMIN_ACCESS_TOKEN_TTL
        : env.ACCESS_TOKEN_TTL;

    const accessToken = await new SignJWT({ ...access })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(access.sub)
      .setIssuedAt()
      .setExpirationTime(accessTokenTtl)
      .sign(accessKey);

    const refreshToken = await new SignJWT({
      sid: refresh.sid,
      family: refresh.family,
      type: refresh.type,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(refresh.sub)
      .setJti(refresh.jti)
      .setIssuedAt()
      .setExpirationTime(refreshExpiresAt)
      .sign(refreshKey);

    return { accessToken, refreshToken, expiresIn: accessTokenTtl };
  }

  static async verifyAccess(token: string): Promise<AccessClaims> {
    const { payload } = await jwtVerify(token, accessKey);

    return payload as unknown as AccessClaims;
  }

  static async verifyRefresh(token: string): Promise<RefreshClaims> {
    const { payload } = await jwtVerify(token, refreshKey);
    if (payload.type !== 'refresh') throw new Error('Invalid token type');

    return payload as unknown as RefreshClaims;
  }
}
