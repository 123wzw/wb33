import { useEffect, useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { WorkflowInstance } from '../types';

const statusMap: Record<string, string> = {
  DRAFT: 'badge-draft',
  RUNNING: 'badge-running',
  SUCCEEDED: 'badge-succeeded',
  FAILED: 'badge-failed',
  CANCELLED: 'badge-skipped',
};

const statusText: Record<string, string> = {
  DRAFT: '草稿',
  RUNNING: '运行中',
  SUCCEEDED: '成功',
  FAILED: '失败',
  CANCELLED: '已取消',
};

export default function WorkflowDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [workflow, setWorkflow] = useState<any>(null);
  const [instances, setInstances] = useState<WorkflowInstance[]>([]);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [activeTab, setActiveTab] = useState('overview');

  useEffect(() => {
    loadData();
  }, [id]);

  async function loadData() {
    if (!id) return;
    try {
      setLoading(true);
      const wf = await api.getWorkflow(id);
      setWorkflow(wf);
      setInstances(wf.instances || []);
    } catch (error) {
      console.error('Failed to load workflow:', error);
    } finally {
      setLoading(false);
    }
  }

  async function handleStart() {
    if (!id) return;
    try {
      setStarting(true);
      const instance = await api.startWorkflow(id, {});
      navigate(`/instances/${instance.id}`);
    } catch (error) {
      alert(error instanceof Error ? error.message : '启动失败');
    } finally {
      setStarting(false);
    }
  }

  async function handleDelete() {
    if (!id || !confirm('确定要删除此工作流吗？')) return;
    try {
      await api.deleteWorkflow(id);
      navigate('/');
    } catch (error) {
      alert(error instanceof Error ? error.message : '删除失败');
    }
  }

  if (loading) return <p>加载中...</p>;
  if (!workflow) return <p>工作流不存在</p>;

  const tasks = workflow.definition?.tasks || [];

  return (
    <div>
      <div className="workflow-header">
        <div>
          <h1>{workflow.name}</h1>
          <p>
            <span className={`badge ${statusMap[workflow.status]}`}>
              {statusText[workflow.status]}
            </span>
            {'  '}
            创建于 {new Date(workflow.createdAt).toLocaleString('zh-CN')}
          </p>
          {workflow.description && <p style={{ marginTop: 8 }}>{workflow.description}</p>}
        </div>
        <div className="actions">
          <button
            className="btn btn-primary"
            onClick={handleStart}
            disabled={starting}
          >
            {starting ? '启动中...' : '▶ 启动工作流'}
          </button>
          <button className="btn btn-secondary" onClick={handleDelete}>
            删除
          </button>
        </div>
      </div>

      <div className="tabs">
        <div
          className={`tab ${activeTab === 'overview' ? 'active' : ''}`}
          onClick={() => setActiveTab('overview')}
        >
          概览
        </div>
        <div
          className={`tab ${activeTab === 'definition' ? 'active' : ''}`}
          onClick={() => setActiveTab('definition')}
        >
          DAG 定义
        </div>
        <div
          className={`tab ${activeTab === 'instances' ? 'active' : ''}`}
          onClick={() => setActiveTab('instances')}
        >
          运行实例
        </div>
      </div>

      {activeTab === 'overview' && (
        <div className="grid grid-3">
          <div className="stat-card">
            <div className="stat-card-value">{tasks.length}</div>
            <div className="stat-card-label">任务数量</div>
          </div>
          <div className="stat-card">
            <div className="stat-card-value">{instances.length}</div>
            <div className="stat-card-label">运行次数</div>
          </div>
          <div className="stat-card">
            <div className="stat-card-value" style={{ color: '#10b981' }}>
              {instances.filter((i) => i.status === 'SUCCEEDED').length}
            </div>
            <div className="stat-card-label">成功次数</div>
          </div>
        </div>
      )}

      {activeTab === 'definition' && (
        <div className="card">
          <h2>DAG 结构</h2>
          <DAGVisualizer tasks={tasks} />
          <div style={{ marginTop: 20 }}>
            <h3 style={{ fontSize: '16px', marginBottom: 12 }}>JSON 定义</h3>
            <pre className="json-preview">
              {JSON.stringify(workflow.definition, null, 2)}
            </pre>
          </div>
        </div>
      )}

      {activeTab === 'instances' && (
        <div className="card">
          <h2>最近运行实例</h2>
          {instances.length === 0 ? (
            <div className="empty-state">
              <p>暂无运行实例</p>
            </div>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>实例 ID</th>
                  <th>状态</th>
                  <th>开始时间</th>
                  <th>结束时间</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {instances.map((inst) => (
                  <tr key={inst.id}>
                    <td style={{ fontFamily: 'monospace', fontSize: '13px' }}>
                      {inst.id.slice(0, 12)}...
                    </td>
                    <td>
                      <span className={`badge ${statusMap[inst.status] || ''}`}>
                        {statusText[inst.status] || inst.status}
                      </span>
                    </td>
                    <td style={{ fontSize: '13px' }}>
                      {new Date(inst.startedAt).toLocaleString('zh-CN')}
                    </td>
                    <td style={{ fontSize: '13px' }}>
                      {inst.endedAt
                        ? new Date(inst.endedAt).toLocaleString('zh-CN')
                        : '-'}
                    </td>
                    <td>
                      <div className="link-buttons">
                        <Link to={`/instances/${inst.id}`}>查看详情</Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}

function DAGVisualizer({ tasks }: { tasks: any[] }) {
  const nodeWidth = 140;
  const nodeHeight = 60;
  const hGap = 60;
  const vGap = 40;
  const padding = 20;

  const levels: string[][] = [];
  const taskMap = new Map(tasks.map((t) => [t.key, t]));
  const assigned = new Set<string>();

  while (assigned.size < tasks.length) {
    const level: string[] = [];
    for (const task of tasks) {
      if (assigned.has(task.key)) continue;
      const deps = task.dependencies || [];
      const allAssigned = deps.every((d: string) => assigned.has(d));
      if (allAssigned) {
        level.push(task.key);
      }
    }
    if (level.length === 0) break;
    levels.push(level);
    level.forEach((k) => assigned.add(k));
  }

  const maxLevelSize = Math.max(...levels.map((l) => l.length), 1);
  const canvasWidth = levels.length * (nodeWidth + hGap) + padding * 2;
  const canvasHeight = maxLevelSize * (nodeHeight + vGap) + padding * 2;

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
    PENDING: '#e5e7eb',
    READY: '#dbeafe',
    RUNNING: '#bfdbfe',
    SUCCEEDED: '#a7f3d0',
    FAILED: '#fecaca',
    SKIPPED: '#d1d5db',
  };

  return (
    <div className="dag-canvas">
      <div
        className="dag-nodes"
        style={{ width: canvasWidth, height: canvasHeight }}
      >
        <svg className="dag-svg" width={canvasWidth} height={canvasHeight}>
          {tasks.map((task) => {
            const from = nodePositions.get(task.key);
            if (!from) return null;
            return (task.dependencies || []).map((dep: string) => {
              const to = nodePositions.get(dep);
              if (!to) return null;
              const x1 = to.x + nodeWidth;
              const y1 = to.y + nodeHeight / 2;
              const x2 = from.x;
              const y2 = from.y + nodeHeight / 2;
              const midX = (x1 + x2) / 2;

              return (
                <path
                  key={`${dep}-${task.key}`}
                  d={`M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`}
                  fill="none"
                  stroke="#9ca3af"
                  strokeWidth="2"
                />
              );
            });
          })}
        </svg>

        {tasks.map((task) => {
          const pos = nodePositions.get(task.key);
          if (!pos) return null;

          return (
            <div
              key={task.key}
              className="dag-node"
              style={{
                left: pos.x,
                top: pos.y,
                width: nodeWidth,
                borderColor: task.status ? statusColor[task.status] : undefined,
                background: task.status ? statusColor[task.status] + '40' : undefined,
              }}
            >
              <div className="dag-node-title">{task.name || task.key}</div>
              <div className="dag-node-type">{task.type}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
