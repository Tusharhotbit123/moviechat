import type { RoleName } from '@prisma/client';

export interface AccessClaims {
  sub: string;
  sid: string;
  email: string;
  roles: RoleName[];
  permissions: string[];
}
export interface RefreshClaims {
  sub: string;
  sid: string;
  jti: string;
  family: string;
  type: 'refresh';
}
export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: string;
}
