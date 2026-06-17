import { z } from 'zod';

export const WorkflowTaskDefinitionSchema = z.object({
  key: z.string(),
  name: z.string(),
  type: z.string(),
  config: z.record(z.unknown()).optional(),
  dependencies: z.array(z.string()).default([]),
  maxRetry: z.number().int().min(0).default(3),
});

export const WorkflowDefinitionSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  tasks: z.array(WorkflowTaskDefinitionSchema).min(1),
});

export type WorkflowDefinition = z.infer<typeof WorkflowDefinitionSchema>;
export type WorkflowTaskDefinition = z.infer<typeof WorkflowTaskDefinitionSchema>;
