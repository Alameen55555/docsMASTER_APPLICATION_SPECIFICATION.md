import { Navigate, Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { AboutPage } from "./pages/AboutPage";
import { HomePage } from "./pages/HomePage";
import { ModuleShell } from "./pages/ModuleShell";
import { NAV_ITEMS } from "./nav";

export function App() {
  return (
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
  );
}
