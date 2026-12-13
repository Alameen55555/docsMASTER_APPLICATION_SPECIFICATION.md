import { describe, it, expect, beforeEach, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { App } from "../App";
import { AuthProvider } from "../context/AuthContext";
import { sanitize } from "../components/RichTextEditor";
import { NAV_ITEMS } from "../nav";
import axe from "axe-core";

const user = { id: 1, email: "pm@example.invalid", displayName: "Jordan Lee", role: "Project Manager" };

const comp = (o: object) => ({ wbs: "1", level: 0, isParent: false, start: "2027-01-04", finish: "2027-01-06", duration: 3, percent: 0, totalFloat: 0, critical: true, baselineStart: null, baselineFinish: null, finishVariance: null, status: "Not Started", overdue: false, ...o });
const base = { parentNo: null, mode: "auto", milestone: false, priority: "Medium", assigned: "", successors: [], start: null };
const SCHEDULE = {
  projectStart: "2027-01-04", calendar: { workdays: [1, 2, 3, 4, 5], holidays: [] }, errors: [], baselineVersion: null,
  health: { total: 2, completed: 0, inProgress: 0, notStarted: 2, overdue: 0, critical: 2, unassigned: 2, projectStart: "2027-01-04", projectFinish: "2027-01-08", finishVariance: null },
  tasks: [
    { ...base, no: 1, name: "Design", duration: 3, percent: 0, predecessors: "", deps: [], successors: [2], computed: comp({}) },
    { ...base, no: 2, name: "Build", duration: 2, percent: 0, predecessors: "1", deps: [{ predecessor: 1, type: "FS", lag: 0 }], computed: comp({ wbs: "2", start: "2027-01-07", finish: "2027-01-08", duration: 2, critical: false, totalFloat: 2 }) },
  ],
};

const RISK_KIND = {
  key: "risk", label: "Risk", plural: "Risks", statuses: ["Open", "Closed"], priorityLabel: null, priorities: [], descriptionLabel: "Description", dateLabel: "Estimated completion date (ECD)",
  fields: [{ key: "probability", label: "Probability (1-5)", type: "int", min: 1, max: 5, required: true, default: 3 }, { key: "impact", label: "Impact (1-5)", type: "int", min: 1, max: 5, required: true, default: 3 }, { key: "response", label: "Response", type: "rich" }],
};
const RISK_ITEM = { no: 1, code: "R-001", kind: "risk", title: "Vendor delay", description: "", owner: "Sam", status: "Open", priority: null, date: "2020-01-01", fields: { probability: 4, impact: 3, response: "" }, severity: "High", severityScore: 12, overdue: true, archived: false };

const ACRONYMS = {
  canEdit: false, categories: ["Cost"], total: 2, reviewStatuses: [],
  items: [
    { id: 1, acronym: "EAC", fullTerm: "Estimate at Completion", definition: "Expected total cost.", category: "Cost", related: ["ETC"], referenceUrl: "https://example.invalid/eac", reviewStatus: "Seeded - needs review" },
    { id: 2, acronym: "ETC", fullTerm: "Estimate to Complete", definition: "Cost to finish.", category: "Cost", related: [], referenceUrl: null, reviewStatus: "Reviewed" },
  ],
};
let aiStatus: object = { enabled: false, provider: null, reason: "AI is disabled until an approved provider is configured.", kinds: [] };
const AI_DRAFT = {
  no: 1, code: "AI-001", kind: "risks", status: "Draft", provider: "local-rules", title: "Risks summary draft for PRJ-001", notice: "AI-generated draft. Not approved; do not publish.",
  paragraphs: [{ text: "1 risks recorded; 1 open.", sources: ["R-001"] }], missing: ["Open risks with no owner: R-001."], reviewNote: "", humanEdited: false, requestedBy: "Pat", reviewedBy: null,
};
const SUMMARY = {
  projects: 1, active: 1, byStatus: { Planning: 1 }, byHealth: { Green: 1 }, averageProgress: 10, milestonesDue: 2, milestonesOverdue: 1, openRisks: 3, highRisks: 1, openIssues: 0, criticalIssues: 0,
  overdueActions: 0, overdueTasks: 0, behindSchedule: 0, projectsWithoutBaseline: 1, scheduleErrors: 0, managers: [{ name: "Jordan Lee", projects: 1 }], resources: [],
};
const PORTFOLIO = {
  generatedAt: "2026-01-01T00:00:00Z", truncated: false, limit: 200, summary: SUMMARY,
  options: { customer: ["C"], program: [], portfolio: [], manager: ["Jordan Lee"], status: ["Planning"], health: ["Green"] },
  hierarchy: [{ portfolio: "(Unassigned)", summary: SUMMARY, programs: [{ program: "(Unassigned)", projects: ["PRJ-001"], summary: SUMMARY }] }],
  projects: [{ id: "PRJ-001", name: "Demo", customer: "C", portfolio: "(Unassigned)", program: "(Unassigned)", manager: "Jordan Lee", status: "Planning", health: "Green", progress: 10, startDate: "2027-01-04", targetDate: "2027-03-01", forecastFinish: null, baselineFinish: null, finishVariance: null, scheduleError: false, overdueTasks: 0, openRisks: 3, highRisks: 1, openIssues: 0, criticalIssues: 0, overdueActions: 0, milestonesDue: 2, milestonesOverdue: 1 }],
};

const CLOSURE = {
  state: { acceptanceStatus: "Not Requested", acceptedBy: "", acceptanceDate: null, acceptanceNotes: "", closureDate: null, closedAt: null, closedBy: null },
  readiness: { ready: false, blockers: ["1 checklist item(s) are still open."], warnings: ["1 risk(s) are still open."], openRisks: [{ code: "R-001", title: "Vendor delay" }], openIssues: [] },
  template: [], acceptanceStatuses: ["Not Requested", "Pending", "Accepted", "Accepted with Conditions", "Rejected"],
  kinds: { checklist: { label: "Completion checklist item", statuses: ["Open", "Done", "N/A"] }, deliverable: { label: "Final deliverable", statuses: ["Outstanding", "Delivered", "Accepted", "Waived"] }, lesson: { label: "Lesson learned", statuses: ["Went well", "Needs improvement", "Recommendation"] } },
  checklist: [{ no: 1, code: "CL-001", kind: "checklist", title: "Archive documents", status: "Open", owner: "", date: null, notes: "", detail: "" }], deliverables: [], lessons: [],
};
const BENEFITS = { statuses: ["Not Started", "On Track", "At Risk", "Achieved", "Not Achieved"], requiredMonths: 3, benefits: [{ no: 1, code: "B-001", kpi: "Uptime", unit: "%", baseline: 90, target: 99, owner: "", status: "On Track", comments: "", measurements: [{ measuredOn: "2026-01-10", actual: 95, comments: "" }], monthsMeasured: 1, requiredMonths: 3, monitoringComplete: false }] };

const REPORT_CATALOG = {
  types: [
    { key: "executive_status", label: "Executive Status", available: true, sections: ["executive_summary", "milestones"] },
    { key: "closure", label: "Closure", available: false, sections: [], note: "later" },
  ],
  sections: [{ key: "executive_summary", title: "Executive summary", editable: true }, { key: "milestones", title: "Milestones", editable: false }, { key: "risks", title: "Risks", editable: false }],
};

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
      if (url.endsWith("/schedule")) return ok(SCHEDULE);
      if (url === "/api/register-kinds") return ok([RISK_KIND]);
      if (url.startsWith("/api/portfolio")) return ok(PORTFOLIO);
      if (url.startsWith("/api/acronyms")) return ok(ACRONYMS);
      if (url === "/api/ai/status") return ok(aiStatus);
      if (url.endsWith("/ai/drafts") && init?.method === "POST") return { ok: true, status: 201, json: async () => AI_DRAFT };
      if (url.endsWith("/ai/drafts/1/review")) return ok({ ...AI_DRAFT, status: "Approved" });
      if (url.endsWith("/ai/drafts")) return ok([]);
      if (url.endsWith("/closure")) return ok(CLOSURE);
      if (url.endsWith("/closure/benefits")) return ok(BENEFITS);
      if (url.endsWith("/closure/items") && init?.method === "POST") return { ok: true, status: 201, json: async () => ({}) };
      if (url === "/api/report-types") return ok(REPORT_CATALOG);
      if (url.endsWith("/report-templates")) return ok([]);
      if (url.endsWith("/reports/preview")) return ok({ title: "Executive Status", type: "executive_status", generatedAt: "2026-01-01T00:00:00Z", sections: [{ key: "executive_summary", title: "Executive summary", html: "<h2>Executive summary</h2>", missing: ["No narrative has been written; a person must write or review it."] }] });
      if (url.endsWith("/reports") && init?.method === "POST") return { ok: true, status: 201, json: async () => ({ no: 1, code: "RPT-001" }) };
      if (url.endsWith("/reports")) return ok([]);
      if (url.includes("/registers/risk?")) return ok({ total: 2, items: [RISK_ITEM, { ...RISK_ITEM, no: 2, code: "R-002", title: "Fine", overdue: false }] });
      if (url.includes("/registers/risk") && init?.method === "POST") return { ok: true, json: async () => RISK_ITEM };
      if (url.endsWith("/registers/overview")) return ok({ risk: { label: "Risks", total: 2, open: 2, overdue: 1, highOrCritical: 1 } });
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

  it("redirects unknown routes home", async () => {
    renderApp("/no-such-page");
    expect(await screen.findByRole("heading", { level: 1 })).not.toHaveTextContent("PM Acronyms");
  });
});

describe("PM Acronyms", () => {
  beforeEach(() => {
    mockApi(true);
    sessionStorage.setItem("lipmp.devToken", "dev:pm@example.invalid");
  });

  it("lists entries, flags review state, hides admin controls and secures links", async () => {
    renderApp("/pm-acronyms");
    expect(await screen.findByRole("heading", { level: 1, name: "PM Acronyms" })).toBeInTheDocument();
    expect(await screen.findByText("Estimate at Completion")).toBeInTheDocument();
    expect(screen.getByText("(Seeded - needs review)")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add term" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Reference" })).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("sends the search to the API", async () => {
    renderApp("/pm-acronyms");
    await screen.findByText("Estimate at Completion");
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "cost" } });
    await vi.waitFor(() => expect((fetch as unknown as { mock: { calls: string[][] } }).mock.calls.some((c) => c[0] === "/api/acronyms?q=cost")).toBe(true));
  });

  it("is linked from About", async () => {
    renderApp("/about");
    expect(await screen.findByRole("link", { name: "Browse PM Acronyms" })).toHaveAttribute("href", "/pm-acronyms");
  });
});

describe("Portfolio", () => {
  beforeEach(() => {
    mockApi(true);
    sessionStorage.setItem("lipmp.devToken", "dev:pm@example.invalid");
  });

  it("shows the dashboard summary, charts and honest filter notice", async () => {
    renderApp("/portfolio");
    expect(await screen.findByRole("group", { name: "Milestones overdue" })).toHaveTextContent("1");
    expect(screen.getByRole("img", { name: /Projects by health: Green 1/ })).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent(/Business unit and project type/i);
  });

  it("sends filters to the API and drills down from the hierarchy", async () => {
    renderApp("/portfolio");
    await screen.findByRole("option", { name: "Green" });
    fireEvent.change(screen.getByLabelText("Health"), { target: { value: "Green" } });
    await vi.waitFor(() => expect((fetch as unknown as { mock: { calls: string[][] } }).mock.calls.some((c) => c[0] === "/api/portfolio?health=Green")).toBe(true));
    fireEvent.click(screen.getByRole("tab", { name: "Hierarchy" }));
    fireEvent.click(await screen.findByRole("button", { name: "Open schedule for PRJ-001" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Project Schedule" })).toBeInTheDocument();
  });
});

describe("Closure", () => {
  beforeEach(() => {
    mockApi(true);
    sessionStorage.setItem("lipmp.devToken", "dev:pm@example.invalid");
    localStorage.setItem("lipmp.selectedProject", "PRJ-001");
  });

  it("lists the six subsections, the checklist and closure blockers", async () => {
    renderApp("/closure");
    expect(await screen.findByText("Archive documents")).toBeInTheDocument();
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Completion Checklist", "Customer Acceptance", "Final Deliverables", "Lessons Learned", "Closure Report", "Benefits Realization"]);
    fireEvent.click(screen.getByRole("tab", { name: "Closure Report" }));
    expect(screen.getByText(/Blocked: 1 checklist item/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve closure" })).toBeDisabled();
  });

  it("adds a checklist item and shows benefit monitoring progress", async () => {
    renderApp("/closure");
    fireEvent.change(await screen.findByLabelText("Title"), { target: { value: "Release team" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await vi.waitFor(() => expect((fetch as unknown as { mock: { calls: [string, RequestInit?][] } }).mock.calls.some((c) => c[0].endsWith("/closure/items") && c[1]?.method === "POST")).toBe(true));
    fireEvent.click(screen.getByRole("tab", { name: "Benefits Realization" }));
    expect(await screen.findByText(/1 of 3 \(incomplete\)/)).toBeInTheDocument();
  });
});

describe("Project Schedule grid", () => {
  beforeEach(() => {
    mockApi(true);
    sessionStorage.setItem("lipmp.devToken", "dev:pm@example.invalid");
    localStorage.setItem("lipmp.selectedProject", "PRJ-001");
  });

  it("renders computed schedule, health and highlights critical tasks", async () => {
    renderApp("/project-schedule");
    fireEvent.click(await screen.findByRole("tab", { name: "Grid" }));
    const grid = await screen.findByRole("table", { name: "Schedule grid" });
    expect(within(grid).getByLabelText("Name of task 2")).toHaveValue("Build");
    expect(within(grid).getByText("2027-01-08", { selector: "td" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Schedule health" })).toHaveTextContent("Critical: 2");
    const rows = within(grid).getAllByRole("row");
    expect(rows[1]).toHaveAttribute("data-critical", "true");
    expect(rows[2]).toHaveAttribute("data-critical", "false");
  });

  it("filters by search and sends edits to the API", async () => {
    renderApp("/project-schedule");
    fireEvent.click(await screen.findByRole("tab", { name: "Grid" }));
    const grid = await screen.findByRole("table", { name: "Schedule grid" });
    fireEvent.change(screen.getByLabelText("Search tasks"), { target: { value: "build" } });
    expect(within(grid).queryByLabelText("Name of task 1")).not.toBeInTheDocument();
    const dur = within(grid).getByLabelText("Duration of task 2");
    fireEvent.change(dur, { target: { value: "4" } });
    fireEvent.blur(dur);
    const calls = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls;
    await vi.waitFor(() => expect(calls.some(([u, i]) => u === "/api/projects/PRJ-001/tasks/2" && i?.method === "PATCH" && i.body === JSON.stringify({ duration: 4 }))).toBe(true));
  });
});

describe("Project Schedule views", () => {
  beforeEach(() => {
    mockApi(true);
    sessionStorage.setItem("lipmp.devToken", "dev:pm@example.invalid");
    localStorage.setItem("lipmp.selectedProject", "PRJ-001");
  });
  const openTab = async (name: string) => {
    renderApp("/project-schedule");
    await screen.findByRole("table", { name: "Schedule grid and Gantt: task table" });
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Grid + Gantt", "Grid", "Gantt", "Calendar", "Milestone", "Kanban", "Critical Path", "Portfolio Timeline"]);
    fireEvent.click(screen.getByRole("tab", { name }));
  };

  it("draws Gantt bars and dependency links, and zoom changes the scale", async () => {
    await openTab("Gantt");
    const chart = await screen.findByRole("img", { name: "Gantt chart" });
    expect(screen.queryByRole("table", { name: "Schedule grid" })).not.toBeInTheDocument();
    expect(chart.querySelectorAll("[data-bar='task']")).toHaveLength(2);
    expect(chart.querySelector("[data-link='1 FS 2']")).not.toBeNull();
    const before = chart.getAttribute("data-zoom");
    fireEvent.click(screen.getByRole("button", { name: /month/i }));
    expect(screen.getByRole("img", { name: "Gantt chart" }).getAttribute("data-zoom")).not.toBe(before);
  });

  it("buckets tasks on the Kanban board and lists critical tasks", async () => {
    await openTab("Kanban");
    expect(within(await screen.findByRole("group", { name: "Not Started" })).getByText(/Design/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Critical Path" }));
    const list = await screen.findByRole("table", { name: "Critical task list" });
    expect(within(list).getByText("Design")).toBeInTheDocument();
    expect(within(list).queryByText("Build")).not.toBeInTheDocument();
  });

  it("shows the CSV import panel and previews without saving", async () => {
    renderApp("/project-schedule");
    fireEvent.click(await screen.findByRole("tab", { name: "Grid" }));
    await screen.findByRole("table", { name: "Schedule grid" });
    fireEvent.click(screen.getByRole("button", { name: "Import CSV" }));
    fireEvent.change(screen.getByLabelText("CSV text"), { target: { value: "Task ID,Task Name\n1,X" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    await vi.waitFor(() => {
      const calls = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls;
      expect(calls.some(([u, i]) => u === "/api/projects/PRJ-001/schedule/import" && JSON.parse(i.body).commit === false)).toBe(true);
    });
  });
});
describe("Execution registers", () => {
  beforeEach(() => {
    mockApi(true);
    sessionStorage.setItem("lipmp.devToken", "dev:pm@example.invalid");
    localStorage.setItem("lipmp.selectedProject", "PRJ-001");
  });

  it("shows the eight sections in order and the overview", async () => {
    renderApp("/execution");
    expect(await screen.findByRole("region", { name: "Execution overview" })).toBeInTheDocument();
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Overview", "Risks", "Issues", "Action Items", "Milestones", "Change Requests", "Decisions", "Meeting Notes"]);
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });

  it("lists risks with severity and overdue highlighting, and creates a risk with typed fields", async () => {
    renderApp("/execution");
    fireEvent.click(await screen.findByRole("tab", { name: "Risks" }));
    const table = await screen.findByRole("table", { name: "Risks table" });
    const rows = within(table).getAllByRole("row");
    expect(rows[1]).toHaveAttribute("data-overdue", "true");
    expect(rows[1]).toHaveTextContent("High");
    expect(rows[2]).toHaveAttribute("data-overdue", "false");
    fireEvent.click(await screen.findByRole("button", { name: "New risk" }));
    fireEvent.change(await screen.findByLabelText("Title"), { target: { value: "New risk" } });
    fireEvent.change(screen.getByLabelText("Impact (1-5)"), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Create risk" }));
    const calls = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls;
    await vi.waitFor(() => {
      const c = calls.find(([u, i]) => String(u).endsWith("/registers/risk") && i?.method === "POST");
      expect(c).toBeTruthy();
      const b = JSON.parse(c![1].body);
      expect(b).toMatchObject({ title: "New risk", status: "Open", fields: { probability: 3, impact: 5 } });
    });
  });
});

describe("Reporting", () => {
  beforeEach(() => {
    mockApi(true);
    sessionStorage.setItem("lipmp.devToken", "dev:pm@example.invalid");
    localStorage.setItem("lipmp.selectedProject", "PRJ-001");
  });

  it("shows AI drafting as disabled by default", async () => {
    renderApp("/reporting");
    fireEvent.click(await screen.findByRole("tab", { name: "AI drafts" }));
    expect(await screen.findByText(/AI drafting is disabled/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Generate draft" })).not.toBeInTheDocument();
  });

  it("generates a sourced draft and requires explicit human approval", async () => {
    aiStatus = { enabled: true, provider: "local-rules", reason: "", kinds: ["risks"] };
    try {
      renderApp("/reporting");
      fireEvent.click(await screen.findByRole("tab", { name: "AI drafts" }));
      fireEvent.click(await screen.findByRole("button", { name: "Generate draft" }));
      expect(await screen.findByText(/Not approved; do not publish/)).toBeInTheDocument();
      expect(screen.getByText("Sources: R-001")).toBeInTheDocument();
      expect(screen.getByText("Open risks with no owner: R-001.")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Approve draft" }));
      await vi.waitFor(() => expect((fetch as unknown as { mock: { calls: string[][] } }).mock.calls.some((c) => c[0].endsWith("/ai/drafts/1/review"))).toBe(true));
    } finally {
      aiStatus = { enabled: false, provider: null, reason: "AI is disabled until an approved provider is configured.", kinds: [] };
    }
  });

  it("explains AI drafts are separate, disables unbuilt types and previews with data gaps", async () => {
    renderApp("/reporting");
    expect(await screen.findByText(/never inserted into reports automatically/)).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Closure \(not available yet\)/ })).toBeDisabled();
    expect(within(screen.getByRole("group", { name: /Sections/ })).getByText("Risks")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect(await screen.findByRole("region", { name: "Report preview" })).toHaveTextContent("1 data gap(s) found");
  });

  it("reorders sections and requires a title before saving a report", async () => {
    renderApp("/reporting");
    fireEvent.click(await screen.findByRole("button", { name: "Move Milestones up" }));
    const items = within(screen.getByRole("group", { name: /Sections/ })).getAllByRole("listitem").map((li) => li.textContent ?? "");
    expect(items[0]).toContain("Milestones");
    fireEvent.click(await screen.findByRole("button", { name: "Save report" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter a report title");
    fireEvent.change(screen.getByLabelText("Report title"), { target: { value: "Weekly" } });
    fireEvent.click(screen.getByRole("button", { name: "Save report" }));
    expect(await screen.findByText(/Saved as RPT-001/)).toBeInTheDocument();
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

describe("accessibility (automated axe-core checks; contrast and manual WCAG 2.2 review are not covered)", () => {
  beforeEach(() => {
    mockApi(true);
    sessionStorage.setItem("lipmp.devToken", "dev:pm@example.invalid");
    localStorage.setItem("lipmp.selectedProject", "PRJ-001");
  });
  const cases: [string, string][] = [
    ["/about", "Lumen Integrated Project Management Platform"], ["/pm-acronyms", "PM Acronyms"], ["/portfolio", "Portfolio"], ["/closure", "Closure"], ["/reporting", "Reporting"], ["/execution", "Execution"], ["/project-schedule", "Project Schedule"],
  ];
  it.each(cases)("%s has no detectable violations", async (path, title) => {
    renderApp(path);
    await screen.findByRole("heading", { level: 1, name: title });
    await new Promise((r) => setTimeout(r, 100));
    const res = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
    expect(res.violations.map((v) => `${v.id}: ${v.nodes[0].html.slice(0, 120)}`)).toEqual([]);
  });
});
