import { TaskInstance, TaskStatus } from '@prisma/client';
import { prisma } from './db';

export type TaskResult = {
  success: boolean;
  output?: Record<string, unknown>;
  error?: string;
};

export interface TaskExecutor {
  canExecute(taskType: string): boolean;
  execute(task: TaskInstance): Promise<TaskResult>;
}

export class SleepTaskExecutor implements TaskExecutor {
  canExecute(taskType: string): boolean {
    return taskType === 'sleep';
  }

  async execute(task: TaskInstance): Promise<TaskResult> {
    const config = task.config as Record<string, unknown> | null;
    const durationMs = (config?.durationMs as number) || 3000;

    await new Promise((resolve) => setTimeout(resolve, durationMs));

    return {
      success: true,
      output: {
        durationMs,
        finishedAt: new Date().toISOString(),
      },
    };
  }
}

export class EchoTaskExecutor implements TaskExecutor {
  canExecute(taskType: string): boolean {
    return taskType === 'echo';
  }

  async execute(task: TaskInstance): Promise<TaskResult> {
    const config = task.config as Record<string, unknown> | null;
    const message = (config?.message as string) || 'Hello, World!';

    return {
      success: true,
      output: {
        message,
        echoedAt: new Date().toISOString(),
      },
    };
  }
}

export class RandomFailTaskExecutor implements TaskExecutor {
  canExecute(taskType: string): boolean {
    return taskType === 'randomFail';
  }

  async execute(task: TaskInstance): Promise<TaskResult> {
    const config = task.config as Record<string, unknown> | null;
    const failRate = (config?.failRate as number) ?? 0.5;

    if (Math.random() < failRate) {
      return {
        success: false,
        error: 'Random failure triggered',
      };
    }

    return {
      success: true,
      output: {
        success: true,
        finishedAt: new Date().toISOString(),
      },
    };
  }
}

export class TaskExecutorRegistry {
  private executors: TaskExecutor[] = [];

  register(executor: TaskExecutor): void {
    this.executors.push(executor);
  }

  getExecutor(taskType: string): TaskExecutor | null {
    return this.executors.find((e) => e.canExecute(taskType)) || null;
  }

  hasExecutor(taskType: string): boolean {
    return this.executors.some((e) => e.canExecute(taskType));
  }

  getAllTypes(): string[] {
    const types = new Set<string>();
    for (const executor of this.executors) {
      for (const type of ['sleep', 'echo', 'randomFail']) {
        if (executor.canExecute(type)) types.add(type);
      }
    }
    return Array.from(types);
  }
}

export const defaultExecutorRegistry = new TaskExecutorRegistry();
defaultExecutorRegistry.register(new SleepTaskExecutor());
defaultExecutorRegistry.register(new EchoTaskExecutor());
defaultExecutorRegistry.register(new RandomFailTaskExecutor());

type TaskUpdateData = {
  status?: TaskStatus;
  workerNode?: string | null;
  startedAt?: Date | null;
  endedAt?: Date | null;
  result?: any;
  error?: string | null;
  retryCount?: number;
};

export async function updateTaskStatus(
  taskId: string,
  status: TaskStatus,
  version: number,
  extras: TaskUpdateData = {},
): Promise<TaskInstance | null> {
  try {
    const updated = await prisma.taskInstance.update({
      where: {
        id: taskId,
        version,
      },
      data: {
        status,
        version: {
          increment: 1,
        },
        ...extras,
      },
    });
    return updated;
  } catch (error) {
    console.error(`[Executor] Optimistic lock conflict for task ${taskId}:`, error);
    return null;
  }
}
