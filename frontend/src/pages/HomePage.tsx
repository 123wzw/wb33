import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { Workflow } from '../types';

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

export default function HomePage() {
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const pageSize = 10;

  useEffect(() => {
    loadWorkflows();
  }, [page]);

  async function loadWorkflows() {
    try {
      setLoading(true);
      const data = await api.getWorkflows(page, pageSize);
      setWorkflows(data.workflows);
      setTotal(data.total);
    } catch (error) {
      console.error('Failed to load workflows:', error);
    } finally {
      setLoading(false);
    }
  }

  const totalPages = Math.ceil(total / pageSize);

  return (
    <div>
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2>工作流列表</h2>
          <Link to="/create">
            <button className="btn btn-primary">+ 创建工作流</button>
          </Link>
        </div>

        {loading ? (
          <p>加载中...</p>
        ) : workflows.length === 0 ? (
          <div className="empty-state">
            <h3>暂无工作流</h3>
            <p>点击上方按钮创建第一个工作流</p>
          </div>
        ) : (
          <>
            <table className="table">
              <thead>
                <tr>
                  <th>名称</th>
                  <th>状态</th>
                  <th>创建时间</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {workflows.map((wf) => (
                  <tr key={wf.id}>
                    <td>
                      <Link
                        to={`/workflows/${wf.id}`}
                        style={{ color: '#667eea', textDecoration: 'none', fontWeight: 500 }}
                      >
                        {wf.name}
                      </Link>
                      {wf.description && (
                        <div style={{ fontSize: '12px', color: '#6b7280', marginTop: 2 }}>
                          {wf.description}
                        </div>
                      )}
                    </td>
                    <td>
                      <span className={`badge ${statusMap[wf.status] || ''}`}>
                        {statusText[wf.status] || wf.status}
                      </span>
                    </td>
                    <td style={{ fontSize: '13px', color: '#6b7280' }}>
                      {new Date(wf.createdAt).toLocaleString('zh-CN')}
                    </td>
                    <td>
                      <div className="link-buttons">
                        <Link to={`/workflows/${wf.id}`}>查看</Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {totalPages > 1 && (
              <div className="pagination">
                <button
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page === 1}
                >
                  上一页
                </button>
                {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
                  <button
                    key={p}
                    className={p === page ? 'active' : ''}
                    onClick={() => setPage(p)}
                  >
                    {p}
                  </button>
                ))}
                <button
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={page === totalPages}
                >
                  下一页
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
