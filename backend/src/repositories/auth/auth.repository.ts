import type { Prisma } from '@prisma/client';
import { prisma } from '@/config';

const refreshTokenAlreadyUsed = (): Error =>
  Object.assign(new Error('Refresh token was already rotated'), {
    name: 'RefreshTokenAlreadyUsedError',
  });

export const isRefreshTokenAlreadyUsedError = (error: unknown): boolean =>
  error instanceof Error && error.name === 'RefreshTokenAlreadyUsedError';

export class AuthRepository {
  static findUserByEmail(email: string) {
    return prisma.user.findUnique({
      where: { email },
      include: {
        roles: {
          include: {
            role: { include: { permissions: { include: { permission: true } } } },
          },
        },
      },
    });
  }

  static findUserById(id: string) {
    return prisma.user.findUnique({
      where: { id },
      include: {
        roles: {
          include: {
            role: { include: { permissions: { include: { permission: true } } } },
          },
        },
      },
    });
  }

  static async createUser(data: {
    email: string;
    passwordHash: string;
    displayName: string;
  }) {
    const role = await prisma.role.upsert({
      where: { name: 'USER' },
      update: {},
      create: { name: 'USER', description: 'Default application user' },
    });

    return prisma.user.create({
      data: { ...data, roles: { create: { roleId: role.id } } },
      include: {
        roles: {
          include: {
            role: { include: { permissions: { include: { permission: true } } } },
          },
        },
      },
    });
  }

  static upsertSession(data: {
    userId: string;
    deviceId: string;
    deviceName?: string;
    ipAddress?: string;
    userAgent?: string;
    expiresAt: Date;
  }) {
    const { userId, deviceId, ...rest } = data;

    return prisma.session.upsert({
      where: { userId_deviceId: { userId, deviceId } },
      update: { ...rest, revokedAt: null, lastActiveAt: new Date() },
      create: { userId, deviceId, ...rest },
    });
  }

  static createRefreshToken(data: Prisma.RefreshTokenUncheckedCreateInput) {
    return prisma.refreshToken.create({ data });
  }

  static revokeActiveRefreshTokens(sessionId: string) {
    return prisma.refreshToken.updateMany({
      where: { sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  static findRefreshToken(tokenHash: string) {
    return prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { session: true, user: true },
    });
  }

  static findSession(id: string, userId: string) {
    return prisma.session.findFirst({ where: { id, userId } });
  }

  static rotateToken(
    oldId: string,
    replacement: Prisma.RefreshTokenUncheckedCreateInput,
  ) {
    return prisma.$transaction(async (tx) => {
      const created = await tx.refreshToken.create({ data: replacement });
      const claimed = await tx.refreshToken.updateMany({
        where: { id: oldId, usedAt: null, revokedAt: null },
        data: { usedAt: new Date(), replacedById: created.id },
      });
      if (claimed.count !== 1) throw refreshTokenAlreadyUsed();

      return created;
    });
  }

  static revokeFamilyAndSession(familyId: string, sessionId: string) {
    return prisma.$transaction([
      prisma.refreshToken.updateMany({
        where: { familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
      prisma.session.updateMany({
        where: { id: sessionId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
  }

  static revokeFamily(familyId: string) {
    return prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  static revokeSession(sessionId: string) {
    return prisma.$transaction([
      prisma.session.update({
        where: { id: sessionId },
        data: { revokedAt: new Date() },
      }),
      prisma.refreshToken.updateMany({
        where: { sessionId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
  }

  static revokeAllUserSessions(userId: string) {
    return prisma.$transaction([
      prisma.session.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
      prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
  }

  static touchSession(id: string) {
    return prisma.session.update({ where: { id }, data: { lastActiveAt: new Date() } });
  }
}
