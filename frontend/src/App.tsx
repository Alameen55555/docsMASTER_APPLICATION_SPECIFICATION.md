import { Navigate, Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { AboutPage } from "./pages/AboutPage";
import { HomePage } from "./pages/HomePage";
import { LoginPage } from "./pages/LoginPage";
import { ModuleShell } from "./pages/ModuleShell";
import { ExecutionPage } from "./pages/ExecutionPage";
import { ReportingPage } from "./pages/ReportingPage";
import { PortfolioPage } from "./pages/PortfolioPage";
import { ClosurePage } from "./pages/ClosurePage";
import { PMAcronymsPage } from "./pages/PMAcronymsPage";
import { SchedulePage } from "./pages/SchedulePage";
import { INITIATION_TABS, PLANNING_TABS, ProjectWorkspace } from "./pages/ProjectWorkspace";
import { ProjectProvider } from "./context/ProjectContext";
import { useAuth } from "./context/AuthContext";
import { NAV_ITEMS } from "./nav";

export function App() {
  const { user, loading } = useAuth();
  if (loading) return <p>Loading…</p>;
  if (!user) return <LoginPage />;
  return (
    <ProjectProvider key={user.id}>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<HomePage />} />
          <Route path="/about" element={<AboutPage />} />
          {NAV_ITEMS.filter((n) => !["About", "Initiation", "Planning", "Execution", "Reporting", "Portfolio", "Closure", "Project Schedule", "PM Acronyms"].includes(n.label)).map((n) => (
            <Route key={n.path} path={n.path} element={<ModuleShell title={n.label} />} />
          ))}
          <Route path="/execution" element={<ExecutionPage />} />
          <Route path="/reporting" element={<ReportingPage />} />
          <Route path="/portfolio" element={<PortfolioPage />} />
          <Route path="/closure" element={<ClosurePage />} />
          <Route path="/pm-acronyms" element={<PMAcronymsPage />} />
          <Route path="/project-schedule" element={<SchedulePage />} />
          <Route path="/initiation" element={<ProjectWorkspace title="Initiation" tabs={INITIATION_TABS} />} />
          <Route path="/planning" element={<ProjectWorkspace title="Planning" tabs={PLANNING_TABS} />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </ProjectProvider>
  );
}
