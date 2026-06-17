import { Routes, Route, NavLink } from 'react-router-dom';
import HomePage from './pages/HomePage';
import WorkflowDetailPage from './pages/WorkflowDetailPage';
import CreateWorkflowPage from './pages/CreateWorkflowPage';
import InstanceDetailPage from './pages/InstanceDetailPage';

function App() {
  return (
    <div className="app">
      <header className="header">
        <h1>⚡ 任务编排中心</h1>
        <p>基于数据库的分布式任务调度与编排系统</p>
        <nav className="nav">
          <NavLink to="/" end>
            工作流列表
          </NavLink>
          <NavLink to="/create">创建工作流</NavLink>
        </nav>
      </header>
      <main className="container">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/workflows/:id" element={<WorkflowDetailPage />} />
          <Route path="/create" element={<CreateWorkflowPage />} />
          <Route path="/instances/:id" element={<InstanceDetailPage />} />
        </Routes>
      </main>
    </div>
  );
}

export default App;
