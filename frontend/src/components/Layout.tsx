import { useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { NAV_ITEMS } from "../nav";
import { ProjectSelector } from "./ProjectSelector";
import { useAuth } from "../context/AuthContext";
import { useResizableColumns } from "./useResizableColumns";

export function Layout() {
  const { user, signOut } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  useResizableColumns();
  const { pathname } = useLocation();
  const current = NAV_ITEMS.find((n) => pathname.startsWith(n.path));

  return (
    <div className="app">
      <header className="topbar">
        <button type="button" aria-expanded={!collapsed} aria-controls="main-nav" onClick={() => setCollapsed(!collapsed)}>
          {collapsed ? "Show menu" : "Hide menu"}
        </button>
        <strong>LIPMP</strong>
        <NavLink to="/" className="home-link">Home</NavLink>
        <span className="spacer" />
        <span>{user?.displayName} ({user?.role})</span>
        <button type="button" onClick={() => void signOut()}>Sign out</button>
        <button type="button" aria-label="Notifications">Notifications</button>
        <button type="button" aria-label="Help">Help</button>
      </header>
      <div className="body">
        <nav id="main-nav" aria-label="Main" className={collapsed ? "nav collapsed" : "nav"} hidden={collapsed}>
          <ul>
            {NAV_ITEMS.map((n) => (
              <li key={n.path}>
                <NavLink to={n.path} className={({ isActive }) => (isActive ? "active" : "")}>
                  {n.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <main>
          <ProjectSelector />
          <nav aria-label="Breadcrumb" className="crumbs">
            <NavLink to="/">Home</NavLink>
            {current && <span> / {current.label}</span>}
          </nav>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
