import 'dotenv/config';
import argon2 from 'argon2';
import { PrismaClient } from '@prisma/client';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type AdminSeedResult = 'created' | 'already_exists';

export async function seedAdmin(
  prisma: PrismaClient,
  environment: NodeJS.ProcessEnv = process.env,
): Promise<AdminSeedResult> {
  const email = environment.ADMIN_SEED_EMAIL?.trim().toLowerCase();
  const password = environment.ADMIN_SEED_PASSWORD;

  if (!email || !password) {
    throw new Error('ADMIN_SEED_EMAIL and ADMIN_SEED_PASSWORD are required');
  }

  const existingUser = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  });
  if (existingUser) return 'already_exists';

  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });

  try {
    await prisma.$transaction(async (transaction) => {
      const role = await transaction.role.upsert({
        where: { name: 'SUPER_ADMIN' },
        update: {},
        create: {
          name: 'SUPER_ADMIN',
          description: 'Full administrative access',
        },
      });
      const user = await transaction.user.create({
        data: {
          email,
          passwordHash,
          displayName: 'MovieChat Admin',
          isActive: true,
        },
      });
      await transaction.userRole.create({
        data: { userId: user.id, roleId: role.id },
      });
    });
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'P2002'
    ) {
      return 'already_exists';
    }
    throw error;
  }

  return 'created';
}

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    const result = await seedAdmin(prisma);
    process.stdout.write(
      result === 'created' ? 'Admin user created.\n' : 'Admin user already exists.\n',
    );
  } finally {
    await prisma.$disconnect();
  }
}

const executedFile = process.argv[1];
if (executedFile && fileURLToPath(import.meta.url) === resolve(executedFile))
  await main();
