import { Router } from 'express';
import { workflowService } from './workflowService';
import { z } from 'zod';
import { defaultExecutorRegistry } from './executor';
import { config } from './config';
import { TaskScheduler } from './scheduler';

export function createApiRouter(scheduler: TaskScheduler): Router {
  const router = Router();

  const StartWorkflowSchema = z.object({
    context: z.record(z.unknown()).optional(),
  });

  router.get('/workflows', async (req, res) => {
    try {
      const page = parseInt(req.query.page as string) || 1;
      const pageSize = parseInt(req.query.pageSize as string) || 20;
      const result = await workflowService.getWorkflows(page, pageSize);
      res.json(result);
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
    }
  });

  router.get('/workflows/:id', async (req, res) => {
    try {
      const workflow = await workflowService.getWorkflow(req.params.id);
      if (!workflow) {
        res.status(404).json({ error: 'Workflow not found' });
        return;
      }
      res.json(workflow);
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
    }
  });

  router.post('/workflows', async (req, res) => {
    try {
      const workflow = await workflowService.createWorkflow(req.body);
      res.status(201).json(workflow);
    } catch (error) {
      if (error instanceof z.ZodError) {
        res.status(400).json({ error: 'Invalid workflow definition', details: error.errors });
      } else {
        res.status(400).json({ error: error instanceof Error ? error.message : 'Invalid input' });
      }
    }
  });

  router.post('/workflows/:id/start', async (req, res) => {
    try {
      const parsed = StartWorkflowSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid input', details: parsed.error.errors });
        return;
      }
      const instance = await workflowService.startWorkflow(req.params.id, parsed.data.context);
      scheduler.notifyInstanceChanged(instance.id);
      res.status(201).json(instance);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to start' });
    }
  });

  router.get('/workflows/:id/instances', async (req, res) => {
    try {
      const page = parseInt(req.query.page as string) || 1;
      const pageSize = parseInt(req.query.pageSize as string) || 20;
      const result = await workflowService.getWorkflowInstances(req.params.id, page, pageSize);
      res.json(result);
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
    }
  });

  router.get('/instances/:id', async (req, res) => {
    try {
      const instance = await workflowService.getInstanceDetail(req.params.id);
      if (!instance) {
        res.status(404).json({ error: 'Instance not found' });
        return;
      }
      res.json(instance);
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
    }
  });

  router.get('/instances/:id/tasks', async (req, res) => {
    try {
      const tasks = await workflowService.getTaskInstances(req.params.id);
      res.json(tasks);
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
    }
  });

  router.post('/instances/:id/cancel', async (req, res) => {
    try {
      const instance = await workflowService.cancelWorkflowInstance(req.params.id);
      scheduler.notifyInstanceChanged(req.params.id);
      res.json(instance);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to cancel' });
    }
  });

  router.post('/instances/:id/pause', async (req, res) => {
    try {
      const instance = await workflowService.pauseInstance(req.params.id);
      scheduler.notifyInstanceChanged(req.params.id);
      scheduler.getCache().updateInstancePaused(req.params.id, true);
      console.log(`[API] Instance ${req.params.id} paused`);
      res.json(instance);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to pause' });
    }
  });

  router.post('/instances/:id/resume', async (req, res) => {
    try {
      const instance = await workflowService.resumeInstance(req.params.id);
      scheduler.notifyInstanceChanged(req.params.id);
      scheduler.getCache().updateInstancePaused(req.params.id, false);
      console.log(`[API] Instance ${req.params.id} resumed`);
      res.json(instance);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to resume' });
    }
  });

  router.delete('/workflows/:id', async (req, res) => {
    try {
      await workflowService.deleteWorkflow(req.params.id);
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error' });
    }
  });

  router.get('/task-types', (_req, res) => {
    res.json({ types: defaultExecutorRegistry.getAllTypes() });
  });

  router.get('/status', (_req, res) => {
    const cache = scheduler.getCache();
    res.json({
      nodeId: config.nodeId,
      pollIntervalMs: config.pollIntervalMs,
      maxConcurrentTasks: config.maxConcurrentTasks,
      runningTasks: scheduler.getRunningTaskCount(),
      heartbeats: scheduler.getHeartbeatCount(),
      cache: {
        activeInstances: cache.getActiveInstanceCount(),
        readyTasks: cache.getTotalTaskCountByStatus('READY'),
        runningTasks: cache.getTotalTaskCountByStatus('RUNNING'),
        pendingTasks: cache.getTotalTaskCountByStatus('PENDING'),
        stats: cache.getStats(),
      },
    });
  });

  return router;
}
