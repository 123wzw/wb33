import { prisma } from './db';
import { WorkflowStatus, TaskStatus } from '@prisma/client';

async function seed() {
  console.log('Seeding database with sample data...');

  const sampleWorkflow = {
    name: '示例工作流 - 数据处理流水线',
    description: '一个演示用的数据处理工作流，包含数据获取、处理和输出',
    tasks: [
      {
        key: 'fetch_data',
        name: '获取数据',
        type: 'echo',
        config: { message: 'Data fetched successfully' },
        dependencies: [],
        maxRetry: 3,
      },
      {
        key: 'process_a',
        name: '处理分支A',
        type: 'sleep',
        config: { durationMs: 1500 },
        dependencies: ['fetch_data'],
        maxRetry: 3,
      },
      {
        key: 'process_b',
        name: '处理分支B',
        type: 'sleep',
        config: { durationMs: 2000 },
        dependencies: ['fetch_data'],
        maxRetry: 3,
      },
      {
        key: 'validate',
        name: '数据校验',
        type: 'randomFail',
        config: { failRate: 0.2 },
        dependencies: ['process_a', 'process_b'],
        maxRetry: 2,
      },
      {
        key: 'output',
        name: '输出结果',
        type: 'echo',
        config: { message: 'Workflow completed successfully!' },
        dependencies: ['validate'],
        maxRetry: 3,
      },
    ],
  };

  const workflow = await prisma.workflow.create({
    data: {
      name: sampleWorkflow.name,
      description: sampleWorkflow.description,
      definition: sampleWorkflow as any,
      status: WorkflowStatus.DRAFT,
    },
  });

  console.log(`Created workflow: ${workflow.name} (${workflow.id})`);

  console.log('Seed completed!');
}

seed()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
