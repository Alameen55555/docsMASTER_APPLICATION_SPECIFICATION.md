import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { App } from "../App";
import { ProjectProvider } from "../context/ProjectContext";
import { sanitize } from "../components/RichTextEditor";
import { NAV_ITEMS } from "../nav";

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => [] })));
});

describe("navigation", () => {
  it("renders the nine menu items in the required order", () => {
    render(
      <MemoryRouter>
        <ProjectProvider><App /></ProjectProvider>
      </MemoryRouter>,
    );
    const links = within(screen.getByRole("navigation", { name: "Main" })).getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual([
      "About", "Initiation", "Planning", "Execution", "Reporting", "Portfolio", "Closure", "Project Schedule", "PM Acronyms",
    ]);
    expect(NAV_ITEMS).toHaveLength(9);
  });

  it("renders each non-About route as an honest shell", () => {
    render(
      <MemoryRouter initialEntries={["/planning"]}>
        <ProjectProvider><App /></ProjectProvider>
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "Planning" })).toBeInTheDocument();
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
