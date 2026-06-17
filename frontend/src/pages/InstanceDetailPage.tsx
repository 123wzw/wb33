import { useEffect, useState, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import { api } from '../api';
import { TaskInstance } from '../types';

const statusMap: Record<string, string> = {
  PENDING: 'badge-pending',
  READY: 'badge-ready',
  RUNNING: 'badge-running',
  SUCCEEDED: 'badge-succeeded',
  FAILED: 'badge-failed',
  SKIPPED: 'badge-skipped',
  DRAFT: 'badge-draft',
  RUNNING_WF: 'badge-running',
  SUCCEEDED_WF: 'badge-succeeded',
  FAILED_WF: 'badge-failed',
  CANCELLED: 'badge-skipped',
};

const statusText: Record<string, string> = {
  PENDING: '待处理',
  READY: '就绪',
  RUNNING: '运行中',
  SUCCEEDED: '成功',
  FAILED: '失败',
  SKIPPED: '已跳过',
  DRAFT: '草稿',
  CANCELLED: '已取消',
};

export default function InstanceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [instance, setInstance] = useState<any>(null);
  const [tasks, setTasks] = useState<TaskInstance[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('dag');

  const loadData = useCallback(async () => {
    if (!id) return;
    try {
      const data = await api.getInstance(id);
      setInstance(data);
      setTasks(data.tasks || []);
    } catch (error) {
      console.error('Failed to load instance:', error);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadData();

    const isRunning = instance?.status === 'RUNNING';
    if (!isRunning) return;

    const timer = setInterval(loadData, 2000);
    return () => clearInterval(timer);
  }, [loadData, instance?.status]);

  async function handleCancel() {
    if (!id || !confirm('确定要取消此工作流实例吗？')) return;
    try {
      await api.cancelInstance(id);
      loadData();
    } catch (error) {
      alert(error instanceof Error ? error.message : '取消失败');
    }
  }

  async function handlePause() {
    if (!id || !confirm('确定要暂停此工作流吗？暂停后已运行的任务将在完成后不再调度新任务。')) return;
    try {
      await api.pauseInstance(id);
      loadData();
    } catch (error) {
      alert(error instanceof Error ? error.message : '暂停失败');
    }
  }

  async function handleResume() {
    if (!id) return;
    try {
      await api.resumeInstance(id);
      loadData();
    } catch (error) {
      alert(error instanceof Error ? error.message : '恢复失败');
    }
  }

  if (loading) return <p>加载中...</p>;
  if (!instance) return <p>实例不存在</p>;

  const taskMap = new Map(tasks.map((t) => [t.taskKey, t]));

  const successCount = tasks.filter((t) => t.status === 'SUCCEEDED').length;
  const failedCount = tasks.filter((t) => t.status === 'FAILED').length;
  const runningCount = tasks.filter((t) => t.status === 'RUNNING').length;
  const pendingCount = tasks.filter(
    (t) => t.status === 'PENDING' || t.status === 'READY',
  ).length;

  const duration = instance.endedAt
    ? new Date(instance.endedAt).getTime() - new Date(instance.startedAt).getTime()
    : Date.now() - new Date(instance.startedAt).getTime();

  const durationStr = (ms: number) => {
    const seconds = Math.floor(ms / 1000);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    if (hours > 0) return `${hours}h ${minutes % 60}m`;
    if (minutes > 0) return `${minutes}m ${seconds % 60}s`;
    return `${seconds}s`;
  };

  const nodeWidth = 140;
  const nodeHeight = 60;
  const hGap = 60;
  const vGap = 40;
  const padding = 20;

  const levels: string[][] = [];
  const assigned = new Set<string>();

  while (assigned.size < tasks.length) {
    const level: string[] = [];
    for (const task of tasks) {
      if (assigned.has(task.taskKey)) continue;
      const allAssigned = task.dependencies.every((d) => assigned.has(d));
      if (allAssigned) level.push(task.taskKey);
    }
    if (level.length === 0) break;
    levels.push(level);
    level.forEach((k) => assigned.add(k));
  }

  const maxLevelSize = Math.max(...levels.map((l) => l.length), 1);
  const canvasWidth = Math.max(levels.length * (nodeWidth + hGap) + padding * 2, 400);
  const canvasHeight = Math.max(maxLevelSize * (nodeHeight + vGap) + padding * 2, 200);

  const nodePositions = new Map<string, { x: number; y: number }>();

  levels.forEach((level, levelIdx) => {
    const totalHeight = level.length * nodeHeight + (level.length - 1) * vGap;
    const startY = (canvasHeight - totalHeight) / 2;
    level.forEach((key, idx) => {
      nodePositions.set(key, {
        x: padding + levelIdx * (nodeWidth + hGap),
        y: startY + idx * (nodeHeight + vGap),
      });
    });
  });

  const statusColor: Record<string, string> = {
    PENDING: '#fef3c7',
    READY: '#dbeafe',
    RUNNING: '#93c5fd',
    SUCCEEDED: '#6ee7b7',
    FAILED: '#fca5a5',
    SKIPPED: '#d1d5db',
  };

  const statusBorderColor: Record<string, string> = {
    PENDING: '#f59e0b',
    READY: '#3b82f6',
    RUNNING: '#2563eb',
    SUCCEEDED: '#10b981',
    FAILED: '#ef4444',
    SKIPPED: '#6b7280',
  };

  return (
    <div>
      <div className="workflow-header">
        <div>
          <h1>
            <Link
              to={`/workflows/${instance.workflowId}`}
              style={{ color: '#667eea', textDecoration: 'none' }}
            >
              {instance.workflow?.name}
            </Link>
            {' / '}实例详情
          </h1>
          <p>
            <span className={`badge ${statusMap[instance.status] || ''}`}>
              {statusText[instance.status] || instance.status}
            </span>
            {instance.paused && (
              <span className="badge badge-draft" style={{ marginLeft: 8 }}>
                ⏸ 已暂停
              </span>
            )}
            {'  '}
            运行时长: {durationStr(duration)}
          </p>
        </div>
        {instance.status === 'RUNNING' && (
          <div className="actions">
            {!instance.paused ? (
              <button className="btn btn-secondary" onClick={handlePause}>
                ⏸ 暂停调度
              </button>
            ) : (
              <button className="btn btn-primary" onClick={handleResume}>
                ▶ 恢复调度
              </button>
            )}
            <button className="btn btn-secondary" onClick={handleCancel}>
              取消运行
            </button>
          </div>
        )}
      </div>

      <div className="grid grid-4" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
        <div className="stat-card">
          <div className="stat-card-value" style={{ color: '#6b7280' }}>
            {pendingCount}
          </div>
          <div className="stat-card-label">待执行</div>
        </div>
        <div className="stat-card">
          <div className="stat-card-value" style={{ color: '#3b82f6' }}>
            {runningCount}
          </div>
          <div className="stat-card-label">运行中</div>
        </div>
        <div className="stat-card">
          <div className="stat-card-value" style={{ color: '#10b981' }}>
            {successCount}
          </div>
          <div className="stat-card-label">成功</div>
        </div>
        <div className="stat-card">
          <div className="stat-card-value" style={{ color: '#ef4444' }}>
            {failedCount}
          </div>
          <div className="stat-card-label">失败</div>
        </div>
      </div>

      <div className="card" style={{ marginTop: 20 }}>
        <div className="tabs">
          <div
            className={`tab ${activeTab === 'dag' ? 'active' : ''}`}
            onClick={() => setActiveTab('dag')}
          >
            DAG 视图
          </div>
          <div
            className={`tab ${activeTab === 'list' ? 'active' : ''}`}
            onClick={() => setActiveTab('list')}
          >
            任务列表
          </div>
          <div
            className={`tab ${activeTab === 'timeline' ? 'active' : ''}`}
            onClick={() => setActiveTab('timeline')}
          >
            时间线
          </div>
        </div>

        {activeTab === 'dag' && (
          <div className="dag-canvas" style={{ minHeight: canvasHeight + 40 }}>
            <div
              className="dag-nodes"
              style={{ width: canvasWidth, height: canvasHeight }}
            >
              <svg className="dag-svg" width={canvasWidth} height={canvasHeight}>
                {tasks.map((task) => {
                  const from = nodePositions.get(task.taskKey);
                  if (!from) return null;
                  return task.dependencies.map((dep) => {
                    const to = nodePositions.get(dep);
                    if (!to) return null;
                    const x1 = to.x + nodeWidth;
                    const y1 = to.y + nodeHeight / 2;
                    const x2 = from.x;
                    const y2 = from.y + nodeHeight / 2;
                    const midX = (x1 + x2) / 2;

                    const depTask = taskMap.get(dep);
                    const strokeColor = depTask
                      ? statusBorderColor[depTask.status] || '#9ca3af'
                      : '#9ca3af';

                    return (
                      <path
                        key={`${dep}-${task.taskKey}`}
                        d={`M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`}
                        fill="none"
                        stroke={strokeColor}
                        strokeWidth="2"
                      />
                    );
                  });
                })}
              </svg>

              {tasks.map((task) => {
                const pos = nodePositions.get(task.taskKey);
                if (!pos) return null;

                return (
                  <div
                    key={task.id}
                    className="dag-node"
                    style={{
                      left: pos.x,
                      top: pos.y,
                      width: nodeWidth,
                      background: statusColor[task.status] || '#fff',
                      borderColor: statusBorderColor[task.status] || '#e5e7eb',
                    }}
                    title={`${task.taskName} - ${statusText[task.status]}`}
                  >
                    <div className="dag-node-title">{task.taskName}</div>
                    <div className="dag-node-type">{task.taskType}</div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {activeTab === 'list' && (
          <table className="table">
            <thead>
              <tr>
                <th>任务</th>
                <th>类型</th>
                <th>状态</th>
                <th>重试</th>
                <th>执行节点</th>
                <th>开始时间</th>
                <th>结束时间</th>
              </tr>
            </thead>
            <tbody>
              {tasks.map((task) => (
                <tr key={task.id}>
                  <td>
                    <div style={{ fontWeight: 500 }}>{task.taskName}</div>
                    <div style={{ fontSize: '11px', color: '#6b7280' }}>
                      {task.dependencies.length > 0 && (
                        <>
                          依赖: {task.dependencies.join(', ')}
                        </>
                      )}
                    </div>
                  </td>
                  <td>{task.taskType}</td>
                  <td>
                    <span className={`badge ${statusMap[task.status] || ''}`}>
                      {statusText[task.status] || task.status}
                    </span>
                  </td>
                  <td>
                    {task.retryCount}/{task.maxRetry}
                  </td>
                  <td style={{ fontSize: '12px' }}>{task.workerNode || '-'}</td>
                  <td style={{ fontSize: '12px' }}>
                    {task.startedAt
                      ? new Date(task.startedAt).toLocaleTimeString('zh-CN')
                      : '-'}
                  </td>
                  <td style={{ fontSize: '12px' }}>
                    {task.endedAt
                      ? new Date(task.endedAt).toLocaleTimeString('zh-CN')
                      : '-'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {activeTab === 'timeline' && (
          <div className="gantt-chart">
            {tasks.map((task) => {
              const startTime = task.startedAt
                ? new Date(task.startedAt).getTime()
                : null;
              const endTime = task.endedAt
                ? new Date(task.endedAt).getTime()
                : instance.status === 'RUNNING'
                  ? Date.now()
                  : null;

              const overallStart = Math.min(
                ...tasks
                  .filter((t) => t.startedAt)
                  .map((t) => new Date(t.startedAt!).getTime()),
                new Date(instance.startedAt).getTime(),
              );
              const overallEnd = Math.max(
                ...tasks
                  .filter((t) => t.endedAt)
                  .map((t) => new Date(t.endedAt!).getTime()),
                instance.endedAt
                  ? new Date(instance.endedAt).getTime()
                  : Date.now(),
              );

              const totalDuration = overallEnd - overallStart || 1;
              const left = startTime
                ? ((startTime - overallStart) / totalDuration) * 100
                : 0;
              const width = startTime && endTime
                ? Math.max(((endTime - startTime) / totalDuration) * 100, 2)
                : startTime
                  ? 2
                  : 0;

              return (
                <div key={task.id} className="gantt-row">
                  <div className="gantt-label">{task.taskName}</div>
                  <div className="gantt-bar-container">
                    {(startTime || task.status !== 'PENDING') && (
                      <div
                        className="gantt-bar"
                        style={{
                          left: `${left}%`,
                          width: `${width}%`,
                          background: statusColor[task.status] || '#e5e7eb',
                        }}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="card">
        <h2>实例信息</h2>
        <div className="grid grid-2">
          <div>
            <p style={{ marginBottom: 8 }}>
              <strong>实例 ID:</strong>{' '}
              <span style={{ fontFamily: 'monospace' }}>{instance.id}</span>
            </p>
            <p style={{ marginBottom: 8 }}>
              <strong>开始时间:</strong>{' '}
              {new Date(instance.startedAt).toLocaleString('zh-CN')}
            </p>
            <p>
              <strong>结束时间:</strong>{' '}
              {instance.endedAt
                ? new Date(instance.endedAt).toLocaleString('zh-CN')
                : '-'}
            </p>
          </div>
          <div>
            <p style={{ marginBottom: 8 }}>
              <strong>状态:</strong> {statusText[instance.status] || instance.status}
            </p>
            <p>
              <strong>总任务数:</strong> {tasks.length}
            </p>
          </div>
        </div>
        {instance.error && (
          <div
            style={{
              marginTop: 12,
              padding: 12,
              background: '#fee2e2',
              borderRadius: 6,
              color: '#991b1b',
            }}
          >
            <strong>错误:</strong> {instance.error}
          </div>
        )}
      </div>
    </div>
  );
}
