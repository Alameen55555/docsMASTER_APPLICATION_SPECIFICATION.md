import { useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { NAV_ITEMS } from "../nav";
import { ProjectSelector } from "./ProjectSelector";

export function Layout() {
  const [collapsed, setCollapsed] = useState(false);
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
        <button type="button" aria-label="Notifications">Notifications</button>
        <button type="button" aria-label="Help">Help</button>
        <button type="button" aria-label="User menu">User</button>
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
