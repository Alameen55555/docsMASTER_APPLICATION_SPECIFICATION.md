import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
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
    renderApp("/planning");
    expect(await screen.findByRole("heading", { level: 1, name: "Planning" })).toBeInTheDocument();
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
