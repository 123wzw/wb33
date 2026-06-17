import { TaskStatus, WorkflowStatus } from '@prisma/client';
import { prisma } from './db';

type CachedTaskStatus = TaskStatus;

interface WorkflowInstanceCacheEntry {
  id: string;
  status: WorkflowStatus;
  paused: boolean;
  taskCounts: Record<CachedTaskStatus, number>;
  updatedAt: Date;
}

interface CacheStats {
  syncs: number;
  incrementalSyncs: number;
  fullSyncs: number;
  cacheHits: number;
  cacheMisses: number;
  lastSyncAt: Date | null;
}

export class StateCache {
  private instanceCache: Map<string, WorkflowInstanceCacheEntry> = new Map();
  private lastFullSyncAt: Date = new Date(0);
  private lastIncrementalSyncAt: Date = new Date(0);
  private fullSyncIntervalMs: number;
  private isSyncing = false;
  private stats: CacheStats = {
    syncs: 0,
    incrementalSyncs: 0,
    fullSyncs: 0,
    cacheHits: 0,
    cacheMisses: 0,
    lastSyncAt: null,
  };

  constructor(fullSyncIntervalSeconds: number = 60) {
    this.fullSyncIntervalMs = fullSyncIntervalSeconds * 1000;
  }

  async sync(): Promise<void> {
    if (this.isSyncing) return;
    this.isSyncing = true;

    try {
      const now = new Date();
      const shouldFullSync =
        now.getTime() - this.lastFullSyncAt.getTime() > this.fullSyncIntervalMs;

      if (shouldFullSync) {
        await this.fullSync(now);
      } else {
        await this.incrementalSync(now);
      }

      this.stats.syncs++;
      this.stats.lastSyncAt = now;
    } finally {
      this.isSyncing = false;
    }
  }

  private async fullSync(now: Date): Promise<void> {
    const activeInstances = await prisma.workflowInstance.findMany({
      where: {
        status: { in: [WorkflowStatus.RUNNING] },
      },
      select: {
        id: true,
        status: true,
        paused: true,
        updatedAt: true,
      },
    });

    const taskAggregates = await prisma.taskInstance.groupBy({
      by: ['workflowInstanceId', 'status'],
      _count: { status: true },
      where: {
        workflowInstance: {
          status: WorkflowStatus.RUNNING,
        },
      },
    });

    const newCache = new Map<string, WorkflowInstanceCacheEntry>();

    for (const inst of activeInstances) {
      const taskCounts: Record<CachedTaskStatus, number> = {
        PENDING: 0,
        READY: 0,
        RUNNING: 0,
        SUCCEEDED: 0,
        FAILED: 0,
        SKIPPED: 0,
      };

      const instanceTasks = taskAggregates.filter(
        (t) => t.workflowInstanceId === inst.id,
      );
      for (const agg of instanceTasks) {
        taskCounts[agg.status as CachedTaskStatus] = agg._count.status;
      }

      newCache.set(inst.id, {
        id: inst.id,
        status: inst.status,
        paused: inst.paused,
        taskCounts,
        updatedAt: inst.updatedAt,
      });
    }

    this.instanceCache = newCache;
    this.lastFullSyncAt = now;
    this.lastIncrementalSyncAt = now;
    this.stats.fullSyncs++;

    console.log(
      `[Cache] Full sync completed: ${activeInstances.length} active instances cached`,
    );
  }

  private async incrementalSync(now: Date): Promise<void> {
    const since = this.lastIncrementalSyncAt;

    const changedInstances = await prisma.workflowInstance.findMany({
      where: {
        status: { in: [WorkflowStatus.RUNNING, WorkflowStatus.SUCCEEDED, WorkflowStatus.FAILED, WorkflowStatus.CANCELLED] },
        updatedAt: { gte: since },
      },
      select: {
        id: true,
        status: true,
        paused: true,
        updatedAt: true,
      },
    });

    if (changedInstances.length === 0) {
      this.lastIncrementalSyncAt = now;
      this.stats.incrementalSyncs++;
      return;
    }

    const finishedIds: string[] = [];
    const activeOrRecentlyChanged: string[] = [];

    for (const inst of changedInstances) {
      if (inst.status === WorkflowStatus.RUNNING) {
        activeOrRecentlyChanged.push(inst.id);
      } else {
        finishedIds.push(inst.id);
      }
    }

    for (const id of finishedIds) {
      this.instanceCache.delete(id);
    }

    if (activeOrRecentlyChanged.length > 0) {
      const taskAggregates = await prisma.taskInstance.groupBy({
        by: ['workflowInstanceId', 'status'],
        _count: { status: true },
        where: {
          workflowInstanceId: { in: activeOrRecentlyChanged },
        },
      });

      for (const inst of changedInstances) {
        if (inst.status !== WorkflowStatus.RUNNING) continue;

        const taskCounts: Record<CachedTaskStatus, number> = {
          PENDING: 0,
          READY: 0,
          RUNNING: 0,
          SUCCEEDED: 0,
          FAILED: 0,
          SKIPPED: 0,
        };

        const instanceTasks = taskAggregates.filter(
          (t) => t.workflowInstanceId === inst.id,
        );
        for (const agg of instanceTasks) {
          taskCounts[agg.status as CachedTaskStatus] = agg._count.status;
        }

        this.instanceCache.set(inst.id, {
          id: inst.id,
          status: inst.status,
          paused: inst.paused,
          taskCounts,
          updatedAt: inst.updatedAt,
        });
      }
    }

    this.lastIncrementalSyncAt = now;
    this.stats.incrementalSyncs++;

    if (changedInstances.length > 0) {
      console.log(
        `[Cache] Incremental sync: ${changedInstances.length} instances updated, ` +
          `${finishedIds.length} removed`,
      );
    }
  }

  hasReadyTasksExcludingPaused(): boolean {
    let found = false;
    for (const entry of this.instanceCache.values()) {
      if (entry.paused) continue;
      if (entry.taskCounts.READY > 0) {
        found = true;
        break;
      }
    }
    if (found) this.stats.cacheHits++;
    else this.stats.cacheMisses++;
    return found;
  }

  hasPendingTasksExcludingPaused(): boolean {
    let found = false;
    for (const entry of this.instanceCache.values()) {
      if (entry.paused) continue;
      if (entry.taskCounts.PENDING > 0) {
        found = true;
        break;
      }
    }
    if (found) this.stats.cacheHits++;
    else this.stats.cacheMisses++;
    return found;
  }

  hasRunningTasks(): boolean {
    let found = false;
    for (const entry of this.instanceCache.values()) {
      if (entry.taskCounts.RUNNING > 0) {
        found = true;
        break;
      }
    }
    if (found) this.stats.cacheHits++;
    else this.stats.cacheMisses++;
    return found;
  }

  isInstancePaused(instanceId: string): boolean | null {
    const entry = this.instanceCache.get(instanceId);
    if (!entry) {
      this.stats.cacheMisses++;
      return null;
    }
    this.stats.cacheHits++;
    return entry.paused;
  }

  getPausedInstanceIds(): Set<string> {
    const paused = new Set<string>();
    for (const entry of this.instanceCache.values()) {
      if (entry.paused) {
        paused.add(entry.id);
      }
    }
    return paused;
  }

  getActiveInstanceCount(): number {
    return this.instanceCache.size;
  }

  getTotalTaskCountByStatus(status: CachedTaskStatus): number {
    let total = 0;
    for (const entry of this.instanceCache.values()) {
      total += entry.taskCounts[status] || 0;
    }
    return total;
  }

  invalidateInstance(instanceId: string): void {
    this.instanceCache.delete(instanceId);
    console.log(`[Cache] Invalidated cache for instance ${instanceId}`);
  }

  updateInstancePaused(instanceId: string, paused: boolean): void {
    const entry = this.instanceCache.get(instanceId);
    if (entry) {
      entry.paused = paused;
      entry.updatedAt = new Date();
      console.log(
        `[Cache] Locally updated instance ${instanceId} paused=${paused}`,
      );
    }
  }

  getStats(): CacheStats {
    return { ...this.stats };
  }

  clear(): void {
    this.instanceCache.clear();
    this.lastFullSyncAt = new Date(0);
    this.lastIncrementalSyncAt = new Date(0);
    console.log('[Cache] Cache cleared');
  }
}
