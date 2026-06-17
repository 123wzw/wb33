import { WorkflowStatus, TaskStatus } from '@prisma/client';
import { prisma } from './db';
import { WorkflowDefinition, WorkflowDefinitionSchema } from './types';

export class WorkflowService {
  async createWorkflow(definition: unknown) {
    const parsed = WorkflowDefinitionSchema.parse(definition);

    this.validateDAG(parsed);

    const workflow = await prisma.workflow.create({
      data: {
        name: parsed.name,
        description: parsed.description,
        definition: parsed as unknown as any,
        status: WorkflowStatus.DRAFT,
      },
    });

    return workflow;
  }

  private validateDAG(definition: WorkflowDefinition): void {
    const taskKeys = new Set(definition.tasks.map((t) => t.key));

    for (const task of definition.tasks) {
      for (const dep of task.dependencies) {
        if (!taskKeys.has(dep)) {
          throw new Error(`Task "${task.key}" depends on unknown task "${dep}"`);
        }
        if (dep === task.key) {
          throw new Error(`Task "${task.key}" cannot depend on itself`);
        }
      }
    }

    const visited = new Set<string>();
    const visiting = new Set<string>();

    const hasCycle = (taskKey: string): boolean => {
      if (visiting.has(taskKey)) return true;
      if (visited.has(taskKey)) return false;

      visiting.add(taskKey);
      const task = definition.tasks.find((t) => t.key === taskKey);
      if (task) {
        for (const dep of task.dependencies) {
          if (hasCycle(dep)) return true;
        }
      }
      visiting.delete(taskKey);
      visited.add(taskKey);
      return false;
    };

    for (const task of definition.tasks) {
      if (hasCycle(task.key)) {
        throw new Error(`Cycle detected in workflow DAG involving task "${task.key}"`);
      }
    }
  }

  async startWorkflow(workflowId: string, context?: Record<string, unknown>) {
    const workflow = await prisma.workflow.findUnique({
      where: { id: workflowId },
    });

    if (!workflow) {
      throw new Error('Workflow not found');
    }

    const definition = workflow.definition as unknown as WorkflowDefinition;

    const instance = await prisma.$transaction(async (tx) => {
      const wfInstance = await tx.workflowInstance.create({
        data: {
          workflowId,
          status: WorkflowStatus.RUNNING,
          context: (context || {}) as any,
        },
      });

      const taskInstances = definition.tasks.map((task) => ({
        workflowInstanceId: wfInstance.id,
        taskKey: task.key,
        taskName: task.name,
        taskType: task.type,
        config: (task.config || {}) as any,
        status: TaskStatus.PENDING,
        dependencies: task.dependencies,
        maxRetry: task.maxRetry,
      }));

      await tx.taskInstance.createMany({
        data: taskInstances,
      });

      return wfInstance;
    });

    return instance;
  }

  async getWorkflows(page: number = 1, pageSize: number = 20) {
    const skip = (page - 1) * pageSize;

    const [workflows, total] = await Promise.all([
      prisma.workflow.findMany({
        skip,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
      }),
      prisma.workflow.count(),
    ]);

    return { workflows, total, page, pageSize };
  }

  async getWorkflow(id: string) {
    return prisma.workflow.findUnique({
      where: { id },
      include: {
        instances: {
          orderBy: { createdAt: 'desc' },
          take: 10,
        },
      },
    });
  }

  async getWorkflowInstances(
    workflowId: string,
    page: number = 1,
    pageSize: number = 20,
  ) {
    const skip = (page - 1) * pageSize;

    const [instances, total] = await Promise.all([
      prisma.workflowInstance.findMany({
        where: { workflowId },
        skip,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
      }),
      prisma.workflowInstance.count({ where: { workflowId } }),
    ]);

    return { instances, total, page, pageSize };
  }

  async getInstanceDetail(instanceId: string) {
    return prisma.workflowInstance.findUnique({
      where: { id: instanceId },
      include: {
        workflow: true,
        tasks: {
          orderBy: { createdAt: 'asc' },
        },
      },
    });
  }

  async getTaskInstances(instanceId: string) {
    return prisma.taskInstance.findMany({
      where: { workflowInstanceId: instanceId },
      orderBy: { createdAt: 'asc' },
    });
  }

  async cancelWorkflowInstance(instanceId: string) {
    return prisma.$transaction(async (tx) => {
      const instance = await tx.workflowInstance.update({
        where: { id: instanceId },
        data: {
          status: WorkflowStatus.CANCELLED,
          endedAt: new Date(),
        },
      });

      await tx.taskInstance.updateMany({
        where: {
          workflowInstanceId: instanceId,
          status: { in: [TaskStatus.PENDING, TaskStatus.READY] },
        },
        data: {
          status: TaskStatus.SKIPPED,
          error: 'Workflow cancelled',
        },
      });

      return instance;
    });
  }

  async deleteWorkflow(id: string) {
    await prisma.workflow.delete({ where: { id } });
  }

  async pauseInstance(instanceId: string) {
    const instance = await prisma.workflowInstance.findUnique({
      where: { id: instanceId },
      select: { status: true, paused: true },
    });

    if (!instance) {
      throw new Error('Instance not found');
    }

    if (instance.status !== 'RUNNING') {
      throw new Error('Can only pause RUNNING instances');
    }

    if (instance.paused) {
      throw new Error('Instance is already paused');
    }

    return prisma.workflowInstance.update({
      where: { id: instanceId },
      data: { paused: true },
    });
  }

  async resumeInstance(instanceId: string) {
    const instance = await prisma.workflowInstance.findUnique({
      where: { id: instanceId },
      select: { status: true, paused: true },
    });

    if (!instance) {
      throw new Error('Instance not found');
    }

    if (instance.status !== 'RUNNING') {
      throw new Error('Can only resume RUNNING instances');
    }

    if (!instance.paused) {
      throw new Error('Instance is not paused');
    }

    return prisma.workflowInstance.update({
      where: { id: instanceId },
      data: { paused: false },
    });
  }
}

export const workflowService = new WorkflowService();
