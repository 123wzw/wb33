export const config = {
  port: parseInt(process.env.PORT || '3000', 10),
  pollIntervalMs: parseInt(process.env.POLL_INTERVAL_MS || '2000', 10),
  nodeId: process.env.NODE_ID || `node-${process.pid}`,
  maxConcurrentTasks: parseInt(process.env.MAX_CONCURRENT_TASKS || '5', 10),
  lockTtlSeconds: parseInt(process.env.LOCK_TTL_SECONDS || '300', 10),
  taskTimeoutSeconds: parseInt(process.env.TASK_TIMEOUT_SECONDS || '600', 10),
};
