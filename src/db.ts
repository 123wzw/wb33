import { PrismaClient } from '@prisma/client';

export const prisma = new PrismaClient({
  log: ['error', 'warn'],
});

export async function connectDb() {
  try {
    await prisma.$connect();
    console.log('[DB] Database connected successfully');
  } catch (error) {
    console.error('[DB] Failed to connect to database:', error);
    throw error;
  }
}

export async function disconnectDb() {
  await prisma.$disconnect();
  console.log('[DB] Database disconnected');
}
