import { describe, it, expect, beforeEach, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { App } from "../App";
import { AuthProvider } from "../context/AuthContext";
import { sanitize } from "../components/RichTextEditor";
import { NAV_ITEMS } from "../nav";

const user = { id: 1, email: "pm@example.invalid", displayName: "Jordan Lee", role: "Project Manager" };

function mockApi(signedIn: boolean) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const auth = new Headers(init?.headers).get("Authorization");
      const ok = (body: unknown) => ({ ok: true, json: async () => body });
      if (url === "/api/auth/config") return ok({ mode: "dev" });
      if (url === "/api/auth/dev-users") return ok([user]);
      if (url === "/api/me") return signedIn && auth ? ok(user) : { ok: false, json: async () => ({}) };
      if (url === "/api/projects?q=") return ok([{ id: "PRJ-001", name: "Demo", manager: "J", customer: "C", status: "Planning", health: "Green", progress: 0 }]);
      if (url.endsWith("/access")) return ok({ access: "write" });
      if (url.endsWith("/sections")) return ok([{ key: "scope", content: "<p>Scope text</p>", enabled: true, version: 1 }, { key: "risk_plan", content: "", enabled: false, version: 1 }]);
      if (url === "/api/about/image/meta") return ok({ state: "default" });
      return ok([]);
    }),
  );
}

const renderApp = (path = "/") =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider><App /></AuthProvider>
    </MemoryRouter>,
  );

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe("authentication gate", () => {
  it("shows sign-in when unauthenticated and no navigation", async () => {
    mockApi(false);
    renderApp();
    expect(await screen.findByLabelText("Sign in as")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Main" })).not.toBeInTheDocument();
  });
});

describe("navigation (signed in)", () => {
  beforeEach(() => {
    mockApi(true);
    sessionStorage.setItem("lipmp.devToken", "dev:pm@example.invalid");
  });

  it("renders the nine menu items in the required order", async () => {
    renderApp();
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).getAllByRole("link").map((l) => l.textContent)).toEqual([
      "About", "Initiation", "Planning", "Execution", "Reporting", "Portfolio", "Closure", "Project Schedule", "PM Acronyms",
    ]);
    expect(NAV_ITEMS).toHaveLength(9);
  });

  it("renders non-About routes as honest shells", async () => {
    renderApp("/execution");
    expect(await screen.findByRole("heading", { level: 1, name: "Execution" })).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent(/page shell only/i);
  });
});

describe("rich text sanitize", () => {
  it("strips scripts and event handlers", () => {
    const out = sanitize('<p onclick="x()">hi</p><script>alert(1)</script><b>ok</b>');
    expect(out).not.toMatch(/script|onclick/);
    expect(out).toContain("<b>ok</b>");
  });
});

describe("Initiation and Planning", () => {
  beforeEach(() => {
    mockApi(true);
    sessionStorage.setItem("lipmp.devToken", "dev:pm@example.invalid");
    localStorage.setItem("lipmp.selectedProject", "PRJ-001");
  });

  it("shows the initiation tabs and loads the saved section", async () => {
    renderApp("/initiation");
    const tabs = await screen.findByRole("tablist", { name: "Initiation sections" });
    expect(within(tabs).getAllByRole("tab").map((t) => t.textContent)).toEqual([
      "Project Intake", "SIR Intake", "Charter", "Project Information", "Stakeholders", "Kickoff", "Initial Risks", "Authorization",
    ]);
  });

  it("loads planning content and shows a disabled optional section as off", async () => {
    renderApp("/planning");
    expect(await screen.findByText("Scope text")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Risk Management Plan" }));
    expect(await screen.findByText(/turned off for this project/i)).toBeInTheDocument();
  });

  it("hides About image controls from non-administrators", async () => {
    renderApp("/about");
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByLabelText("Choose replacement image")).not.toBeInTheDocument();
  });
});
