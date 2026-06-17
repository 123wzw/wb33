import { Workflow, WorkflowInstance, TaskInstance } from './types';

const API_BASE = '/api';

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_BASE}${url}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...options.headers,
    },
  });

  if (!res.ok) {
    const error = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(error.error || res.statusText);
  }

  if (res.status === 204) return undefined as T;
  return res.json();
}

export const api = {
  getWorkflows: (page = 1, pageSize = 20) =>
    request<{ workflows: Workflow[]; total: number; page: number; pageSize: number }>(
      `/workflows?page=${page}&pageSize=${pageSize}`,
    ),

  getWorkflow: (id: string) =>
    request<Workflow & { instances: WorkflowInstance[] }>(`/workflows/${id}`),

  createWorkflow: (data: any) =>
    request<Workflow>('/workflows', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  startWorkflow: (id: string, context?: Record<string, unknown>) =>
    request<WorkflowInstance>(`/workflows/${id}/start`, {
      method: 'POST',
      body: JSON.stringify({ context }),
    }),

  deleteWorkflow: (id: string) =>
    request<void>(`/workflows/${id}`, { method: 'DELETE' }),

  getWorkflowInstances: (workflowId: string, page = 1, pageSize = 20) =>
    request<{ instances: WorkflowInstance[]; total: number; page: number; pageSize: number }>(
      `/workflows/${workflowId}/instances?page=${page}&pageSize=${pageSize}`,
    ),

  getInstance: (id: string) =>
    request<WorkflowInstance & { workflow: Workflow; tasks: TaskInstance[] }>(
      `/instances/${id}`,
    ),

  getInstanceTasks: (id: string) =>
    request<TaskInstance[]>(`/instances/${id}/tasks`),

  cancelInstance: (id: string) =>
    request<WorkflowInstance>(`/instances/${id}/cancel`, { method: 'POST' }),

  pauseInstance: (id: string) =>
    request<WorkflowInstance>(`/instances/${id}/pause`, { method: 'POST' }),

  resumeInstance: (id: string) =>
    request<WorkflowInstance>(`/instances/${id}/resume`, { method: 'POST' }),

  getTaskTypes: () =>
    request<{ types: string[] }>('/task-types'),
};
