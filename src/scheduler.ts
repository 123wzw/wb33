import { TaskStatus, WorkflowStatus } from '@prisma/client';
import { prisma } from './db';
import { config } from './config';
import { DistributedLock } from './lock';
import { StateCache } from './cache';
import {
  TaskExecutorRegistry,
  defaultExecutorRegistry,
  updateTaskStatus,
  TaskResult,
} from './executor';

export class TaskScheduler {
  private lock: DistributedLock;
  private registry: TaskExecutorRegistry;
  private cache: StateCache;
  private runningTasks: Set<string> = new Set();
  private taskInstanceIdMap: Map<string, string> = new Map();
  private heartbeatTimers: Map<string, NodeJS.Timeout> = new Map();
  private pollTimer: NodeJS.Timeout | null = null;
  private isRunning = false;
  private observedNodes: Map<string, { lastSeenActive: number; missCount: number }> = new Map();
  private static readonly NODE_MISS_THRESHOLD = 3;

  constructor(
    registry: TaskExecutorRegistry = defaultExecutorRegistry,
    cache?: StateCache,
  ) {
    this.lock = new DistributedLock(config.nodeId);
    this.registry = registry;
    this.cache = cache || new StateCache(60);
  }

  start(): void {
    if (this.isRunning) return;
    this.isRunning = true;
    console.log(`[Scheduler] Starting on node ${config.nodeId}`);

    this.pollTimer = setInterval(
      () => this.pollAndExecute(),
      config.pollIntervalMs,
    );

    this.pollAndExecute();
  }

  stop(): void {
    this.isRunning = false;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    for (const timer of this.heartbeatTimers.values()) {
      clearInterval(timer);
    }
    this.heartbeatTimers.clear();
    console.log('[Scheduler] Stopped');
  }

  getCache(): StateCache {
    return this.cache;
  }

  notifyInstanceChanged(instanceId: string): void {
    this.cache.invalidateInstance(instanceId);
  }

  private async pollAndExecute(): Promise<void> {
    if (!this.isRunning) return;

    try {
      await this.cache.sync();

      await this.lock.cleanExpiredLocks();

      const shouldMarkReady = this.cache.hasPendingTasksExcludingPaused();
      const shouldRecover = this.cache.hasRunningTasks();
      const shouldAcquire = this.cache.hasReadyTasksExcludingPaused();

      if (shouldMarkReady) {
        await this.markReadyTasks();
      }
      if (shouldRecover) {
        await this.recoverZombieTasks();
      }
      if (shouldAcquire || shouldMarkReady) {
        await this.cache.sync();
        if (this.cache.hasReadyTasksExcludingPaused()) {
          await this.acquireAndExecuteTasks();
        }
      }
    } catch (error) {
      console.error('[Scheduler] Poll error:', error);
    }
  }

  private async markReadyTasks(): Promise<void> {
    const pausedIds = this.cache.getPausedInstanceIds();

    const pendingTasks = await prisma.taskInstance.findMany({
      where: {
        status: TaskStatus.PENDING,
        NOT: {
          workflowInstanceId: { in: Array.from(pausedIds) },
        },
      },
      select: {
        id: true,
        workflowInstanceId: true,
        dependencies: true,
      },
    });

    if (pendingTasks.length === 0) return;

    for (const task of pendingTasks) {
      const instancePaused = this.cache.isInstancePaused(task.workflowInstanceId);
      if (instancePaused === true) continue;

      if (task.dependencies.length === 0) {
        await prisma.taskInstance.updateMany({
          where: {
            id: task.id,
            status: TaskStatus.PENDING,
          },
          data: { status: TaskStatus.READY },
        });
        continue;
      }

      const depTasks = await prisma.taskInstance.findMany({
        where: {
          workflowInstanceId: task.workflowInstanceId,
          taskKey: { in: task.dependencies },
        },
        select: { status: true },
      });

      const allSucceeded = depTasks.every(
        (t) => t.status === TaskStatus.SUCCEEDED || t.status === TaskStatus.SKIPPED,
      );
      const anyFailed = depTasks.some((t) => t.status === TaskStatus.FAILED);

      if (anyFailed) {
        await prisma.taskInstance.updateMany({
          where: {
            id: task.id,
            status: TaskStatus.PENDING,
          },
          data: { status: TaskStatus.SKIPPED, error: 'Dependency failed' },
        });
      } else if (allSucceeded && depTasks.length === task.dependencies.length) {
        await prisma.taskInstance.updateMany({
          where: {
            id: task.id,
            status: TaskStatus.PENDING,
          },
          data: { status: TaskStatus.READY },
        });
      }
    }
  }

  private async recoverZombieTasks(): Promise<void> {
    const now = new Date();
    const zombieGracePeriod = Math.min(
      config.lockTtlSeconds * 1000 * 0.5,
      30 * 1000,
    );

    const expiredLocks = await this.lock.findExpiredLocks();
    const zombieTaskIds: string[] = [];
    const suspectedDeadNodes = new Set<string>();

    for (const lock of expiredLocks) {
      if (lock.expiredForMs > zombieGracePeriod) {
        zombieTaskIds.push(lock.taskKey);
        suspectedDeadNodes.add(lock.lockedBy);
      }
      this.trackNodeHealth(lock.lockedBy, false);
    }

    for (const nodeId of suspectedDeadNodes) {
      if (this.isNodePresumedDead(nodeId)) {
        console.log(`[Scheduler] Node ${nodeId} is presumed dead, cleaning up its locks`);
        await this.lock.cleanLocksForDeadNode(nodeId);
        this.observedNodes.delete(nodeId);
      }
    }

    if (zombieTaskIds.length === 0) return;

    const zombies = await prisma.$queryRaw<Array<{
      id: string;
      version: number;
      taskKey: string;
      workerNode: string | null;
      retryCount: number;
      maxRetry: number;
      workflowInstanceId: string;
    }>>`
      SELECT id, version, "taskKey", "workerNode", "retryCount", "maxRetry", "workflowInstanceId"
      FROM "TaskInstance"
      WHERE status = ${TaskStatus.RUNNING}::"TaskStatus"
        AND id = ANY(${zombieTaskIds}::text[])
      ORDER BY "startedAt" ASC
      FOR UPDATE SKIP LOCKED
    `;

    if (!Array.isArray(zombies) || zombies.length === 0) return;

    console.log(`[Scheduler] Found ${zombies.length} zombie tasks to recover`);

    for (const zombie of zombies) {
      const instancePaused = this.cache.isInstancePaused(zombie.workflowInstanceId);
      if (instancePaused === true) {
        continue;
      }
      await this.recoverSingleZombie(zombie);
    }
  }

  private async recoverSingleZombie(zombie: {
    id: string;
    version: number;
    taskKey: string;
    workerNode: string | null;
    retryCount: number;
    maxRetry: number;
    workflowInstanceId: string;
  }): Promise<void> {
    const lockInfo = await this.lock.getLockInfo(zombie.id);
    if (lockInfo.locked && lockInfo.lockedBy !== config.nodeId) {
      if (lockInfo.ttlRemainingMs && lockInfo.ttlRemainingMs > 5000) {
        console.log(`[Scheduler] Zombie ${zombie.id} re-locked by ${lockInfo.lockedBy}, skipping`);
        return;
      }
    }

    const stolen = await this.lock.forceSteal(zombie.id);
    if (!stolen) {
      console.log(`[Scheduler] Failed to steal lock for zombie ${zombie.id}`);
      return;
    }

    const lockRecheck = await this.lock.getLockInfo(zombie.id);
    if (!lockRecheck.locked || lockRecheck.lockedBy !== config.nodeId) {
      console.log(`[Scheduler] Lock race condition for ${zombie.id}, aborting recovery`);
      return;
    }

    try {
      const shouldRetry = zombie.retryCount < zombie.maxRetry;
      const newStatus = shouldRetry ? TaskStatus.READY : TaskStatus.FAILED;
      const attempt = zombie.retryCount + 1;
      const errorMsg = shouldRetry
        ? `Recovered zombie from ${zombie.workerNode || 'unknown node'} (attempt ${attempt})`
        : `Zombie task timed out from ${zombie.workerNode || 'unknown node'} after max retries`;

      const recovered = await prisma.taskInstance.updateMany({
        where: {
          id: zombie.id,
          status: TaskStatus.RUNNING,
          version: zombie.version,
        },
        data: shouldRetry
          ? {
              status: newStatus,
              workerNode: null,
              startedAt: null,
              retryCount: { increment: 1 },
              error: errorMsg,
              version: { increment: 1 },
            }
          : {
              status: newStatus,
              workerNode: null,
              endedAt: new Date(),
              error: errorMsg,
              version: { increment: 1 },
            },
      });

      if (recovered.count > 0) {
        console.log(
          `[Scheduler] Recovered zombie ${zombie.taskKey} (${zombie.id}) ` +
            `from ${zombie.workerNode}, new status=${newStatus}`,
        );

        await this.lock.release(zombie.id);
        this.cache.invalidateInstance(zombie.workflowInstanceId);

        if (!shouldRetry) {
          await this.checkWorkflowCompletion(zombie.workflowInstanceId);
        }
      } else {
        console.log(`[Scheduler] Zombie ${zombie.id} changed state before recovery, aborting`);
        await this.lock.release(zombie.id);
      }
    } catch (error) {
      console.error(`[Scheduler] Failed to recover zombie ${zombie.id}:`, error);
      await this.lock.release(zombie.id);
    }
  }

  private trackNodeHealth(nodeId: string, active: boolean): void {
    if (nodeId === config.nodeId) return;

    const now = Date.now();
    const observed = this.observedNodes.get(nodeId);

    if (active) {
      this.observedNodes.set(nodeId, { lastSeenActive: now, missCount: 0 });
    } else if (observed) {
      observed.missCount += 1;
    } else {
      this.observedNodes.set(nodeId, { lastSeenActive: now, missCount: 1 });
    }
  }

  private isNodePresumedDead(nodeId: string): boolean {
    const observed = this.observedNodes.get(nodeId);
    if (!observed) return false;
    return observed.missCount >= TaskScheduler.NODE_MISS_THRESHOLD;
  }

  private async acquireAndExecuteTasks(): Promise<void> {
    if (this.runningTasks.size >= config.maxConcurrentTasks) return;

    const availableSlots = config.maxConcurrentTasks - this.runningTasks.size;
    const pausedIds = this.cache.getPausedInstanceIds();

    let readyTasksQuery;
    if (pausedIds.size > 0) {
      readyTasksQuery = prisma.$queryRaw<Array<{ id: string; version: number; workflowInstanceId: string }>>`
        SELECT ti.id, ti.version, ti."workflowInstanceId"
        FROM "TaskInstance" ti
        JOIN "WorkflowInstance" wi ON wi.id = ti."workflowInstanceId"
        WHERE ti.status = ${TaskStatus.READY}::"TaskStatus"
          AND wi.paused = FALSE
        ORDER BY ti."createdAt" ASC
        LIMIT ${availableSlots}
        FOR UPDATE SKIP LOCKED
      `;
    } else {
      readyTasksQuery = prisma.$queryRaw<Array<{ id: string; version: number; workflowInstanceId: string }>>`
        SELECT id, version, "workflowInstanceId"
        FROM "TaskInstance"
        WHERE status = ${TaskStatus.READY}::"TaskStatus"
        ORDER BY "createdAt" ASC
        LIMIT ${availableSlots}
        FOR UPDATE SKIP LOCKED
      `;
    }

    const readyTasks = await readyTasksQuery;

    if (!Array.isArray(readyTasks) || readyTasks.length === 0) return;

    for (const task of readyTasks) {
      if (this.runningTasks.size >= config.maxConcurrentTasks) break;

      const instancePaused = this.cache.isInstancePaused(task.workflowInstanceId);
      if (instancePaused === true) continue;

      const locked = await this.lock.acquire(task.id);
      if (!locked) continue;

      const claimed = await prisma.taskInstance.updateMany({
        where: {
          id: task.id,
          status: TaskStatus.READY,
          version: task.version,
        },
        data: {
          status: TaskStatus.RUNNING,
          workerNode: config.nodeId,
          startedAt: new Date(),
          version: { increment: 1 },
        },
      });

      if (claimed.count > 0) {
        this.runningTasks.add(task.id);
        this.taskInstanceIdMap.set(task.id, task.workflowInstanceId);
        this.startHeartbeat(task.id, task.workflowInstanceId);
        this.cache.invalidateInstance(task.workflowInstanceId);

        this.executeTask(task.id).finally(() => {
          this.stopHeartbeat(task.id);
          this.runningTasks.delete(task.id);
          this.taskInstanceIdMap.delete(task.id);
          this.lock.release(task.id);
          this.cache.invalidateInstance(task.workflowInstanceId);
        });
      } else {
        await this.lock.release(task.id);
      }
    }
  }

  private startHeartbeat(taskId: string, instanceId: string): void {
    const ttl = this.lock.getTtlSeconds();
    const renewIntervalMs = Math.floor(ttl * 1000 / 3);

    const timer = setInterval(async () => {
      if (!this.runningTasks.has(taskId)) {
        this.stopHeartbeat(taskId);
        return;
      }

      const instancePaused = this.cache.isInstancePaused(instanceId);
      if (instancePaused === true) {
        console.log(
          `[Heartbeat] Instance ${instanceId} is paused, will not renew lock for task ${taskId}`,
        );
        return;
      }

      const renewed = await this.lock.renew(taskId);
      if (!renewed) {
        console.warn(`[Heartbeat] Failed to renew lock for task ${taskId}`);
      }
    }, renewIntervalMs);

    this.heartbeatTimers.set(taskId, timer);
  }

  private stopHeartbeat(taskId: string): void {
    const timer = this.heartbeatTimers.get(taskId);
    if (timer) {
      clearInterval(timer);
      this.heartbeatTimers.delete(taskId);
    }
  }

  private async executeTask(taskId: string): Promise<void> {
    const task = await prisma.taskInstance.findUnique({
      where: { id: taskId },
    });

    if (!task || task.status !== TaskStatus.RUNNING) {
      return;
    }

    const lockInfo = await this.lock.getLockInfo(taskId);
    if (!lockInfo.locked || lockInfo.lockedBy !== config.nodeId) {
      console.warn(
        `[Executor] Task ${task.taskKey} (${taskId}) lost lock before execution, aborting`,
      );
      return;
    }

    const instancePaused = this.cache.isInstancePaused(task.workflowInstanceId);
    if (instancePaused === true) {
      console.log(
        `[Executor] Instance ${task.workflowInstanceId} is paused, ` +
          `yielding task ${task.taskKey} back to READY`,
      );
      const yielded = await prisma.taskInstance.updateMany({
        where: {
          id: taskId,
          status: TaskStatus.RUNNING,
        },
        data: {
          status: TaskStatus.READY,
          workerNode: null,
          startedAt: null,
          error: 'Yielded due to instance pause',
          version: { increment: 1 },
        },
      });
      if (yielded.count > 0) {
        await this.lock.release(taskId);
      }
      return;
    }

    console.log(`[Executor] Executing task ${task.taskKey} (${taskId}) on ${config.nodeId}`);

    const executor = this.registry.getExecutor(task.taskType);
    let result: TaskResult;

    if (!executor) {
      result = {
        success: false,
        error: `No executor found for task type: ${task.taskType}`,
      };
    } else {
      try {
        result = await executor.execute(task);
      } catch (error) {
        result = {
          success: false,
          error: error instanceof Error ? error.message : 'Unknown error',
        };
      }
    }

    const lockCheck = await this.lock.getLockInfo(taskId);
    if (!lockCheck.locked || lockCheck.lockedBy !== config.nodeId) {
      console.warn(
        `[Executor] Task ${task.taskKey} (${taskId}) lock was stolen during execution, ` +
          `skipping state update. Result success=${result.success}`,
      );
      return;
    }

    const currentTask = await prisma.taskInstance.findUnique({
      where: { id: taskId },
    });

    if (!currentTask) return;

    if (result.success) {
      await updateTaskStatus(
        taskId,
        TaskStatus.SUCCEEDED,
        currentTask.version,
        {
          endedAt: new Date(),
          result: result.output as any,
        },
      );
      console.log(`[Executor] Task ${task.taskKey} succeeded`);
    } else {
      const shouldRetry = currentTask.retryCount < currentTask.maxRetry;
      const wasPaused = this.cache.isInstancePaused(currentTask.workflowInstanceId);

      if (shouldRetry && !wasPaused) {
        await updateTaskStatus(
          taskId,
          TaskStatus.READY,
          currentTask.version,
          {
            retryCount: currentTask.retryCount + 1,
            error: result.error,
          },
        );
        console.log(
          `[Executor] Task ${task.taskKey} failed, will retry ` +
            `(${currentTask.retryCount + 1}/${currentTask.maxRetry})`,
        );
      } else {
        await updateTaskStatus(
          taskId,
          TaskStatus.FAILED,
          currentTask.version,
          {
            endedAt: new Date(),
            error: wasPaused
              ? `Aborted: instance paused. Original error: ${result.error}`
              : result.error,
          },
        );
        console.log(`[Executor] Task ${task.taskKey} failed after max retries`);
      }
    }

    await this.checkWorkflowCompletion(task.workflowInstanceId);
  }

  private async checkWorkflowCompletion(workflowInstanceId: string): Promise<void> {
    const tasks = await prisma.taskInstance.findMany({
      where: { workflowInstanceId },
      select: { status: true },
    });

    const allCompleted = tasks.every(
      (t) =>
        t.status === TaskStatus.SUCCEEDED ||
        t.status === TaskStatus.FAILED ||
        t.status === TaskStatus.SKIPPED,
    );

    if (!allCompleted) return;

    const anyFailed = tasks.some((t) => t.status === TaskStatus.FAILED);
    const finalStatus = anyFailed ? WorkflowStatus.FAILED : WorkflowStatus.SUCCEEDED;

    await prisma.workflowInstance.update({
      where: { id: workflowInstanceId },
      data: {
        status: finalStatus,
        endedAt: new Date(),
      },
    });

    this.cache.invalidateInstance(workflowInstanceId);
    console.log(`[Scheduler] Workflow instance ${workflowInstanceId} completed: ${finalStatus}`);
  }

  getRunningTaskCount(): number {
    return this.runningTasks.size;
  }

  getHeartbeatCount(): number {
    return this.heartbeatTimers.size;
  }
}
