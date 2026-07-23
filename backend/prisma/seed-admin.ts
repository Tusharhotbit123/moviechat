import 'dotenv/config';
import argon2 from 'argon2';
import { PrismaClient } from '@prisma/client';

const email = process.env.ADMIN_SEED_EMAIL?.trim().toLowerCase();
const password = process.env.ADMIN_SEED_PASSWORD;

if (!email || !password)
  throw new Error('ADMIN_SEED_EMAIL and ADMIN_SEED_PASSWORD are required');

const prisma = new PrismaClient();

try {
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
  const role = await prisma.role.upsert({
    where: { name: 'SUPER_ADMIN' },
    update: { description: 'Full administrative access' },
    create: { name: 'SUPER_ADMIN', description: 'Full administrative access' },
  });
  const user = await prisma.user.upsert({
    where: { email },
    update: {
      passwordHash,
      displayName: 'MovieChat Admin',
      isActive: true,
      deletedAt: null,
    },
    create: {
      email,
      passwordHash,
      displayName: 'MovieChat Admin',
      isActive: true,
    },
  });
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: user.id, roleId: role.id } },
    update: {},
    create: { userId: user.id, roleId: role.id },
  });
  process.stdout.write(`Seeded SUPER_ADMIN ${email}\n`);
} finally {
  await prisma.$disconnect();
}
