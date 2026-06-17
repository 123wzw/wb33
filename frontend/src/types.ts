export interface Workflow {
  id: string;
  name: string;
  description?: string;
  definition: any;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowInstance {
  id: string;
  workflowId: string;
  status: string;
  paused: boolean;
  startedAt: string;
  endedAt?: string;
  context?: any;
  createdAt: string;
  updatedAt: string;
}

export interface TaskInstance {
  id: string;
  workflowInstanceId: string;
  taskKey: string;
  taskName: string;
  taskType: string;
  config?: any;
  status: string;
  version: number;
  workerNode?: string;
  startedAt?: string;
  endedAt?: string;
  result?: any;
  error?: string;
  retryCount: number;
  maxRetry: number;
  dependencies: string[];
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowTaskDefinition {
  key: string;
  name: string;
  type: string;
  config?: Record<string, unknown>;
  dependencies: string[];
  maxRetry: number;
}

export interface WorkflowDefinition {
  name: string;
  description?: string;
  tasks: WorkflowTaskDefinition[];
}
