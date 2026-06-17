import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { WorkflowTaskDefinition } from '../types';

const TASK_TYPES = ['sleep', 'echo', 'randomFail'];

export default function CreateWorkflowPage() {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [tasks, setTasks] = useState<WorkflowTaskDefinition[]>([
    {
      key: 'task1',
      name: '任务1',
      type: 'echo',
      config: { message: 'Hello from Task 1' },
      dependencies: [],
      maxRetry: 3,
    },
    {
      key: 'task2',
      name: '任务2',
      type: 'sleep',
      config: { durationMs: 2000 },
      dependencies: ['task1'],
      maxRetry: 3,
    },
    {
      key: 'task3',
      name: '任务3',
      type: 'echo',
      config: { message: 'Hello from Task 3' },
      dependencies: ['task1'],
      maxRetry: 3,
    },
    {
      key: 'task4',
      name: '任务4',
      type: 'randomFail',
      config: { failRate: 0.3 },
      dependencies: ['task2', 'task3'],
      maxRetry: 3,
    },
  ]);
  const [selectedTask, setSelectedTask] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const selectedTaskData = tasks.find((t) => t.key === selectedTask);

  function addTask() {
    const newKey = `task${tasks.length + 1}`;
    setTasks([
      ...tasks,
      {
        key: newKey,
        name: `任务${tasks.length + 1}`,
        type: 'echo',
        config: {},
        dependencies: [],
        maxRetry: 3,
      },
    ]);
    setSelectedTask(newKey);
  }

  function updateTask(key: string, updates: Partial<WorkflowTaskDefinition>) {
    setTasks(
      tasks.map((t) => (t.key === key ? { ...t, ...updates } : t)),
    );
  }

  function removeTask(key: string) {
    if (!confirm('确定要删除此任务吗？')) return;
    setTasks(tasks.filter((t) => t.key !== key).map((t) => ({
      ...t,
      dependencies: t.dependencies.filter((d) => d !== key),
    })));
    if (selectedTask === key) setSelectedTask(null);
  }

  function toggleDependency(taskKey: string, depKey: string) {
    const task = tasks.find((t) => t.key === taskKey);
    if (!task) return;

    const hasDep = task.dependencies.includes(depKey);
    updateTask(
      taskKey,
      hasDep
        ? { dependencies: task.dependencies.filter((d) => d !== depKey) }
        : { dependencies: [...task.dependencies, depKey] },
    );
  }

  async function handleSubmit() {
    if (!name.trim()) {
      setError('请输入工作流名称');
      return;
    }
    if (tasks.length === 0) {
      setError('至少添加一个任务');
      return;
    }

    try {
      setSaving(true);
      setError(null);

      const workflow = await api.createWorkflow({
        name,
        description,
        tasks,
      });

      navigate(`/workflows/${workflow.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建失败');
    } finally {
      setSaving(false);
    }
  }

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
      if (assigned.has(task.key)) continue;
      const allAssigned = task.dependencies.every((d) => assigned.has(d));
      if (allAssigned) level.push(task.key);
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

  return (
    <div>
      <div className="card">
        <h2>创建工作流</h2>

        <div className="form-group">
          <label>工作流名称</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="请输入工作流名称"
          />
        </div>

        <div className="form-group">
          <label>描述（可选）</label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="请输入工作流描述"
            rows={2}
          />
        </div>
      </div>

      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2>DAG 可视化</h2>
          <button className="btn btn-primary btn-sm" onClick={addTask}>
            + 添加任务
          </button>
        </div>

        <div className="dag-canvas" style={{ minHeight: canvasHeight + 40 }}>
          <div
            className="dag-nodes"
            style={{ width: canvasWidth, height: canvasHeight }}
          >
            <svg className="dag-svg" width={canvasWidth} height={canvasHeight}>
              {tasks.map((task) => {
                const from = nodePositions.get(task.key);
                if (!from) return null;
                return task.dependencies.map((dep) => {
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
                  className={`dag-node ${selectedTask === task.key ? 'selected' : ''}`}
                  style={{ left: pos.x, top: pos.y, width: nodeWidth }}
                  onClick={() => setSelectedTask(task.key)}
                >
                  <div className="dag-node-title">{task.name}</div>
                  <div className="dag-node-type">{task.type}</div>
                </div>
              );
            })}
          </div>
        </div>

        {tasks.length === 0 && (
          <div className="empty-state">
            <p>点击上方按钮添加任务</p>
          </div>
        )}
      </div>

      {selectedTaskData && (
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h2>任务配置 - {selectedTaskData.name}</h2>
            <button
              className="btn btn-danger btn-sm"
              onClick={() => removeTask(selectedTaskData.key)}
            >
              删除
            </button>
          </div>

          <div className="grid grid-2">
            <div className="form-group">
              <label>任务 Key</label>
              <input
                type="text"
                value={selectedTaskData.key}
                onChange={(e) => {
                  const oldKey = selectedTaskData.key;
                  const newKey = e.target.value;
                  setTasks(
                    tasks.map((t) => {
                      if (t.key === oldKey) return { ...t, key: newKey };
                      return {
                        ...t,
                        dependencies: t.dependencies.map((d) =>
                          d === oldKey ? newKey : d,
                        ),
                      };
                    }),
                  );
                  setSelectedTask(newKey);
                }}
              />
            </div>

            <div className="form-group">
              <label>任务名称</label>
              <input
                type="text"
                value={selectedTaskData.name}
                onChange={(e) =>
                  updateTask(selectedTaskData.key, { name: e.target.value })
                }
              />
            </div>

            <div className="form-group">
              <label>任务类型</label>
              <select
                value={selectedTaskData.type}
                onChange={(e) =>
                  updateTask(selectedTaskData.key, { type: e.target.value })
                }
              >
                {TASK_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label>最大重试次数</label>
              <input
                type="number"
                min="0"
                value={selectedTaskData.maxRetry}
                onChange={(e) =>
                  updateTask(selectedTaskData.key, {
                    maxRetry: parseInt(e.target.value) || 0,
                  })
                }
              />
            </div>
          </div>

          <div className="form-group">
            <label>配置 (JSON)</label>
            <textarea
              value={JSON.stringify(selectedTaskData.config || {}, null, 2)}
              onChange={(e) => {
                try {
                  const config = JSON.parse(e.target.value);
                  updateTask(selectedTaskData.key, { config });
                } catch {
                  // 不处理无效 JSON
                }
              }}
              rows={4}
              style={{ fontFamily: 'monospace', fontSize: '12px' }}
            />
          </div>

          <div className="form-group">
            <label>依赖任务</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {tasks
                .filter((t) => t.key !== selectedTaskData.key)
                .map((task) => (
                  <label
                    key={task.key}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '6px 12px',
                      background: '#f3f4f6',
                      borderRadius: 6,
                      fontSize: '13px',
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={selectedTaskData.dependencies.includes(task.key)}
                      onChange={() =>
                        toggleDependency(selectedTaskData.key, task.key)
                      }
                    />
                    {task.name}
                  </label>
                ))}
              {tasks.filter((t) => t.key !== selectedTaskData.key).length === 0 && (
                <span style={{ color: '#9ca3af', fontSize: '13px' }}>
                  暂无其他任务
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {error && (
        <div style={{ background: '#fee2e2', color: '#991b1b', padding: 12, borderRadius: 8, marginBottom: 16 }}>
          {error}
        </div>
      )}

      <div style={{ display: 'flex', gap: 12, justifyContent: 'flex-end' }}>
        <button className="btn btn-secondary" onClick={() => navigate(-1)}>
          取消
        </button>
        <button
          className="btn btn-primary"
          onClick={handleSubmit}
          disabled={saving}
        >
          {saving ? '创建中...' : '创建工作流'}
        </button>
      </div>
    </div>
  );
}
