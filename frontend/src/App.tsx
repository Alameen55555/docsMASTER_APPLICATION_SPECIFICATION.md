import { Navigate, Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { AboutPage } from "./pages/AboutPage";
import { HomePage } from "./pages/HomePage";
import { LoginPage } from "./pages/LoginPage";
import { ModuleShell } from "./pages/ModuleShell";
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
          {NAV_ITEMS.filter((n) => n.label !== "About").map((n) => (
            <Route key={n.path} path={n.path} element={<ModuleShell title={n.label} />} />
          ))}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </ProjectProvider>
  );
}
