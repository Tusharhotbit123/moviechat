import type { PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { seedAdmin } from '../prisma/seed-admin.js';

const environment = {
  ADMIN_SEED_EMAIL: ' Admin@MovieChat.ai ',
  ADMIN_SEED_PASSWORD: 'strong-password',
};

describe('admin seed', () => {
  it('creates and assigns the admin only when the email is absent', async () => {
    const transaction = {
      role: {
        upsert: vi.fn().mockResolvedValue({ id: 'role-1' }),
      },
      user: {
        create: vi.fn().mockResolvedValue({ id: 'user-1' }),
      },
      userRole: {
        create: vi.fn().mockResolvedValue({}),
      },
    };
    const prisma = {
      user: { findUnique: vi.fn().mockResolvedValue(null) },
      $transaction: vi
        .fn()
        .mockImplementation(
          async (operation: (client: typeof transaction) => Promise<void>) =>
            operation(transaction),
        ),
    } as unknown as PrismaClient;

    await expect(seedAdmin(prisma, environment)).resolves.toBe('created');
    const createCall = transaction.user.create.mock.calls[0]?.[0] as
      | {
          data: {
            email: string;
            passwordHash: string;
            displayName: string;
            isActive: boolean;
          };
        }
      | undefined;
    expect(createCall).toMatchObject({
      data: {
        email: 'admin@moviechat.ai',
        displayName: 'MovieChat Admin',
        isActive: true,
      },
    });
    expect(createCall?.data.passwordHash).not.toBe(environment.ADMIN_SEED_PASSWORD);
    expect(transaction.userRole.create).toHaveBeenCalledWith({
      data: { userId: 'user-1', roleId: 'role-1' },
    });
  });

  it('does not overwrite an existing user', async () => {
    const transaction = vi.fn();
    const prisma = {
      user: { findUnique: vi.fn().mockResolvedValue({ id: 'existing-user' }) },
      $transaction: transaction,
    } as unknown as PrismaClient;

    await expect(seedAdmin(prisma, environment)).resolves.toBe('already_exists');
    expect(transaction).not.toHaveBeenCalled();
  });

  it('treats a concurrent unique constraint as already seeded', async () => {
    const prisma = {
      user: { findUnique: vi.fn().mockResolvedValue(null) },
      $transaction: vi.fn().mockRejectedValue({ code: 'P2002' }),
    } as unknown as PrismaClient;

    await expect(seedAdmin(prisma, environment)).resolves.toBe('already_exists');
  });

  it('requires explicit seed credentials', async () => {
    const prisma = {} as PrismaClient;

    await expect(seedAdmin(prisma, {})).rejects.toThrow(
      'ADMIN_SEED_EMAIL and ADMIN_SEED_PASSWORD are required',
    );
  });
});
