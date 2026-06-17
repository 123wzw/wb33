# 任务编排中心 (Task Orchestrator)

基于关系型数据库（PostgreSQL）的分布式任务编排与调度系统，不依赖 Redis 或 ZooKeeper 等第三方组件。

## 核心特性

- **纯数据库实现**：完全基于 PostgreSQL 实现分布式锁和任务调度，零外部依赖
- **DAG 工作流**：支持有向无环图（DAG）定义的工作流，任务间可配置依赖关系
- **分布式抢占**：多节点部署时，各节点通过数据库乐观锁 + `SELECT FOR UPDATE SKIP LOCKED` 竞争执行任务
- **自动故障恢复**：自动检测卡住的任务，支持自动重试
- **Web 管理界面**：提供可视化 DAG 编辑器和实时运行状态监控

## 技术栈

### 后端
- Node.js + TypeScript
- Express.js
- Prisma ORM
- PostgreSQL

### 前端
- React 18 + TypeScript
- React Router
- Vite

## 架构设计

### 分布式锁机制

系统采用**双层锁**策略保证任务的原子性：

1. **悲观锁（SKIP LOCKED）**：使用 `SELECT FOR UPDATE SKIP LOCKED` 快速抢占就绪任务，跳过已被其他节点锁定的行
2. **乐观锁（Version）**：任务状态变更时使用 version 字段防止并发更新冲突
3. **TaskLock 表**：记录任务锁的持有者和过期时间，支持锁续期和超时释放

### 任务调度流程

```
[PENDING] -- 依赖全部完成 --> [READY] -- 节点抢占 --> [RUNNING]
    |                                                |
    | 依赖失败                                       | 成功/失败
    v                                                v
[SKIPPED]                                   [SUCCEEDED] / [FAILED]
                                                      |
                                                      | 失败且可重试
                                                      v
                                                    [READY]
```

### DAG 依赖解析

调度器每个轮询周期会：
1. 检查所有 PENDING 状态的任务
2. 如果依赖任务全部成功，则标记为 READY
3. 如果任一依赖失败，则标记为 SKIPPED

## 快速开始

### 前置要求

- Node.js >= 18
- PostgreSQL >= 12

### 1. 安装后端依赖

```bash
npm install
```

### 2. 配置数据库

复制 `.env.example` 为 `.env` 并修改数据库连接：

```bash
cp .env.example .env
```

编辑 `.env` 文件：

```
DATABASE_URL="postgresql://postgres:password@localhost:5432/task_orchestrator?schema=public"
PORT=3000
POLL_INTERVAL_MS=2000
NODE_ID="worker-1"
MAX_CONCURRENT_TASKS=5
```

### 3. 初始化数据库

```bash
npx prisma generate
npx prisma migrate dev --name init
```

### 4. 安装前端依赖

```bash
cd frontend
npm install
cd ..
```

### 5. 构建前端

```bash
npm run frontend:build
```

### 6. 启动服务

```bash
npm run dev
```

访问 http://localhost:3000 即可使用 Web 界面。

### 7. 多节点部署（可选）

启动多个实例模拟分布式部署：

```bash
# 节点1
NODE_ID="worker-1" PORT=3000 npm run dev

# 节点2
NODE_ID="worker-2" PORT=3001 npm run dev
```

## 配置说明

| 环境变量 | 默认值 | 说明 |
|---------|-------|------|
| `DATABASE_URL` | - | PostgreSQL 连接字符串 |
| `PORT` | 3000 | HTTP 服务端口 |
| `POLL_INTERVAL_MS` | 2000 | 任务轮询间隔（毫秒） |
| `NODE_ID` | `node-{pid}` | 节点唯一标识，多节点部署时需不同 |
| `MAX_CONCURRENT_TASKS` | 5 | 单节点最大并发任务数 |
| `LOCK_TTL_SECONDS` | 300 | 任务锁超时时间（秒） |
| `TASK_TIMEOUT_SECONDS` | 600 | 任务执行超时时间（秒） |

## API 接口

### 工作流管理

| 方法 | 路径 | 说明 |
|-----|------|------|
| GET | `/api/workflows` | 获取工作流列表 |
| GET | `/api/workflows/:id` | 获取工作流详情 |
| POST | `/api/workflows` | 创建工作流 |
| POST | `/api/workflows/:id/start` | 启动工作流 |
| DELETE | `/api/workflows/:id` | 删除工作流 |

### 实例管理

| 方法 | 路径 | 说明 |
|-----|------|------|
| GET | `/api/workflows/:id/instances` | 获取工作流的实例列表 |
| GET | `/api/instances/:id` | 获取实例详情 |
| GET | `/api/instances/:id/tasks` | 获取实例的任务列表 |
| POST | `/api/instances/:id/cancel` | 取消实例运行 |

### 其他

| 方法 | 路径 | 说明 |
|-----|------|------|
| GET | `/api/task-types` | 获取支持的任务类型 |
| GET | `/api/status` | 获取节点状态 |

## 内置任务类型

| 类型 | 说明 | 配置参数 |
|-----|------|---------|
| `echo` | 回显消息 | `message` - 要回显的消息 |
| `sleep` | 休眠指定时间 | `durationMs` - 休眠时长（毫秒） |
| `randomFail` | 随机失败 | `failRate` - 失败概率（0-1） |

## 项目结构

```
.
├── prisma/
│   └── schema.prisma      # 数据库 Schema
├── src/
│   ├── index.ts           # 服务入口
│   ├── config.ts          # 配置管理
│   ├── db.ts              # 数据库连接
│   ├── lock.ts            # 分布式锁
│   ├── scheduler.ts       # 任务调度器
│   ├── executor.ts        # 任务执行器
│   ├── workflowService.ts # 工作流服务
│   ├── routes.ts          # API 路由
│   └── types.ts           # 类型定义
├── frontend/
│   ├── src/
│   │   ├── pages/         # 页面组件
│   │   ├── App.tsx
│   │   ├── api.ts         # API 客户端
│   │   └── types.ts       # 类型定义
│   └── ...
├── package.json
└── tsconfig.json
```

## 扩展任务类型

实现 `TaskExecutor` 接口即可添加新的任务类型：

```typescript
import { TaskExecutor, TaskResult, defaultExecutorRegistry } from './executor';

class MyTaskExecutor implements TaskExecutor {
  canExecute(taskType: string): boolean {
    return taskType === 'myTask';
  }

  async execute(task: TaskInstance): Promise<TaskResult> {
    // 执行任务逻辑
    return {
      success: true,
      output: { result: 'data' },
    };
  }
}

defaultExecutorRegistry.register(new MyTaskExecutor());
```

## 注意事项

1. 生产环境建议配合 PostgreSQL 连接池使用
2. 多节点部署时确保各节点 `NODE_ID` 唯一
3. 轮询间隔根据业务需求调整，太短会增加数据库压力
4. 任务执行时间较长时建议实现锁续期机制

## License

MIT
