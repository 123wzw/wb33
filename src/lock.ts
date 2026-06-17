import { prisma } from './db';
import { config } from './config';

export class DistributedLock {
  private nodeId: string;
  private ttlSeconds: number;

  constructor(nodeId: string, ttlSeconds: number = config.lockTtlSeconds) {
    this.nodeId = nodeId;
    this.ttlSeconds = ttlSeconds;
  }

  getTtlSeconds(): number {
    return this.ttlSeconds;
  }

  async acquire(taskKey: string): Promise<boolean> {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + this.ttlSeconds * 1000);

    try {
      const result = await prisma.$executeRaw`
        INSERT INTO "TaskLock" ("taskKey", "lockedBy", "lockedAt", "expiresAt", "version")
        VALUES (${taskKey}, ${this.nodeId}, ${now}, ${expiresAt}, 1)
        ON CONFLICT ("taskKey") DO UPDATE
        SET "lockedBy" = ${this.nodeId},
            "lockedAt" = ${now},
            "expiresAt" = ${expiresAt},
            "version" = "TaskLock"."version" + 1
        WHERE "TaskLock"."expiresAt" <= ${now}
           OR "TaskLock"."lockedBy" = ${this.nodeId}
      `;

      return result > 0;
    } catch (error) {
      console.error(`[Lock] Failed to acquire lock for ${taskKey}:`, error);
      return false;
    }
  }

  async forceSteal(taskKey: string): Promise<boolean> {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + this.ttlSeconds * 1000);

    try {
      const result = await prisma.$executeRaw`
        INSERT INTO "TaskLock" ("taskKey", "lockedBy", "lockedAt", "expiresAt", "version")
        VALUES (${taskKey}, ${this.nodeId}, ${now}, ${expiresAt}, 1)
        ON CONFLICT ("taskKey") DO UPDATE
        SET "lockedBy" = ${this.nodeId},
            "lockedAt" = ${now},
            "expiresAt" = ${expiresAt},
            "version" = "TaskLock"."version" + 1
      `;

      return result > 0;
    } catch (error) {
      console.error(`[Lock] Failed to force steal lock for ${taskKey}:`, error);
      return false;
    }
  }

  async release(taskKey: string): Promise<boolean> {
    try {
      const result = await prisma.taskLock.deleteMany({
        where: {
          taskKey,
          lockedBy: this.nodeId,
        },
      });

      return result.count > 0;
    } catch (error) {
      console.error(`[Lock] Failed to release lock for ${taskKey}:`, error);
      return false;
    }
  }

  async forceRelease(taskKey: string): Promise<boolean> {
    try {
      const result = await prisma.taskLock.deleteMany({
        where: { taskKey },
      });

      return result.count > 0;
    } catch (error) {
      console.error(`[Lock] Failed to force release lock for ${taskKey}:`, error);
      return false;
    }
  }

  async renew(taskKey: string): Promise<boolean> {
    const expiresAt = new Date(Date.now() + this.ttlSeconds * 1000);

    try {
      const result = await prisma.taskLock.updateMany({
        where: {
          taskKey,
          lockedBy: this.nodeId,
        },
        data: {
          expiresAt,
        },
      });

      return result.count > 0;
    } catch (error) {
      console.error(`[Lock] Failed to renew lock for ${taskKey}:`, error);
      return false;
    }
  }

  async isLocked(taskKey: string): Promise<boolean> {
    const lock = await prisma.taskLock.findUnique({
      where: { taskKey },
    });

    if (!lock) return false;
    return lock.expiresAt > new Date();
  }

  async getLockInfo(taskKey: string): Promise<{
    locked: boolean;
    lockedBy?: string;
    expiresAt?: Date;
    lockedAt?: Date;
    ttlRemainingMs?: number;
  }> {
    const lock = await prisma.taskLock.findUnique({
      where: { taskKey },
    });

    if (!lock) {
      return { locked: false };
    }

    const now = Date.now();
    return {
      locked: lock.expiresAt.getTime() > now,
      lockedBy: lock.lockedBy,
      expiresAt: lock.expiresAt,
      lockedAt: lock.lockedAt,
      ttlRemainingMs: Math.max(0, lock.expiresAt.getTime() - now),
    };
  }

  async findExpiredLocks(): Promise<Array<{ taskKey: string; lockedBy: string; expiredForMs: number }>> {
    const now = new Date();
    const expired = await prisma.taskLock.findMany({
      where: {
        expiresAt: { lt: now },
      },
      select: {
        taskKey: true,
        lockedBy: true,
        expiresAt: true,
      },
    });

    const nowTs = now.getTime();
    return expired.map((l) => ({
      taskKey: l.taskKey,
      lockedBy: l.lockedBy,
      expiredForMs: nowTs - l.expiresAt.getTime(),
    }));
  }

  async cleanExpiredLocks(): Promise<number> {
    try {
      const result = await prisma.taskLock.deleteMany({
        where: {
          expiresAt: {
            lt: new Date(),
          },
        },
      });

      if (result.count > 0) {
        console.log(`[Lock] Cleaned up ${result.count} expired locks`);
      }
      return result.count;
    } catch (error) {
      console.error('[Lock] Failed to clean expired locks:', error);
      return 0;
    }
  }

  async cleanLocksForDeadNode(deadNodeId: string): Promise<number> {
    try {
      const result = await prisma.taskLock.deleteMany({
        where: {
          lockedBy: deadNodeId,
        },
      });
      if (result.count > 0) {
        console.log(`[Lock] Cleaned up ${result.count} locks held by dead node ${deadNodeId}`);
      }
      return result.count;
    } catch (error) {
      console.error(`[Lock] Failed to clean locks for node ${deadNodeId}:`, error);
      return 0;
    }
  }
}
