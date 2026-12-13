import type { Application, Request, RequestHandler, Response } from "express";
import type { Db } from "./db.js";
import { isValidDate } from "./engine.js";
import { listProjects, type Project } from "./projects.js";
import { registerItems } from "./registers.js";
import { buildSchedule } from "./schedule.js";
import { toCsv } from "./scheduleTools.js";

type Wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => RequestHandler;

const ACTIVE = ["Initiation", "Planning", "Execution", "Closure"];
const MAX_PROJECTS = 200;
const UNASSIGNED = "(Unassigned)";
const today = () => new Date().toISOString().slice(0, 10);
const plusDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

export interface PortfolioRow {
  id: string; name: string; customer: string; portfolio: string; program: string; manager: string; status: string; health: string; priority: string | null;
  progress: number; startDate: string | null; targetDate: string | null; forecastFinish: string | null; baselineFinish: string | null; finishVariance: number | null;
  scheduleError: boolean; tasks: number; overdueTasks: number; criticalTasks: number;
  openRisks: number; highRisks: number; openIssues: number; criticalIssues: number; overdueActions: number;
  milestonesDue: number; milestonesOverdue: number; milestonesCompleted: number; assignees: Record<string, number>;
}

export interface Filters { customer: string; program: string; portfolio: string; manager: string; status: string; health: string; q: string; from: string; to: string }

export function parseFilters(q: Request["query"]): { error: string } | { filters: Filters } {
  const s = (k: string) => (typeof q[k] === "string" ? (q[k] as string).trim() : "");
  const f: Filters = { customer: s("customer"), program: s("program"), portfolio: s("portfolio"), manager: s("manager"), status: s("status"), health: s("health"), q: s("q").toLowerCase(), from: s("from"), to: s("to") };
  for (const k of ["from", "to"] as const) if (f[k] && !isValidDate(f[k])) return { error: `${k} must be a valid date (YYYY-MM-DD)` };
  if (f.from && f.to && f.from > f.to) return { error: "from must not be after to" };
  return { filters: f };
}

async function rowFor(db: Db, p: Project): Promise<PortfolioRow> {
  const pid = Number(p.id.replace("PRJ-", ""));
  const now = today();
  const soon = plusDays(now, 30);
  const sched = await buildSchedule(db, pid);
  const leaves = sched.tasks.filter((t) => t.computed && !t.computed.isParent);
  const ms = sched.tasks.filter((t) => t.milestone && t.computed);
  const [risks, issues, actions] = await Promise.all([registerItems(db, pid, "risk"), registerItems(db, pid, "issue"), registerItems(db, pid, "action")]);
  const openRisks = risks.filter((r) => !["Occurred", "Closed"].includes(r.status));
  const openIssues = issues.filter((i) => !["Resolved", "Closed"].includes(i.status));
  const assignees: Record<string, number> = {};
  for (const t of leaves.filter((x) => !x.milestone && x.assigned.trim())) assignees[t.assigned.trim()] = (assignees[t.assigned.trim()] ?? 0) + 1;
  const h = sched.health;
  return {
    id: p.id, name: p.name, customer: p.customer, portfolio: p.portfolioName || UNASSIGNED, program: p.programName || UNASSIGNED, manager: p.manager || UNASSIGNED,
    status: p.status, health: p.health, priority: p.priority, progress: p.progress, startDate: p.startDate, targetDate: p.targetDate,
    forecastFinish: h?.projectFinish ?? null, baselineFinish: h?.baselineFinish ?? null, finishVariance: h?.finishVariance ?? null,
    scheduleError: !h, tasks: h?.total ?? 0, overdueTasks: h?.overdue ?? 0, criticalTasks: h?.critical ?? 0,
    openRisks: openRisks.length, highRisks: openRisks.filter((r) => r.severity === "High" || r.severity === "Critical").length,
    openIssues: openIssues.length, criticalIssues: openIssues.filter((i) => i.priority === "Critical").length,
    overdueActions: actions.filter((a) => a.overdue).length,
    milestonesDue: ms.filter((m) => m.computed!.status !== "Completed" && !m.computed!.overdue && m.computed!.finish <= soon).length,
    milestonesOverdue: ms.filter((m) => m.computed!.overdue).length,
    milestonesCompleted: ms.filter((m) => m.computed!.status === "Completed").length,
    assignees,
  };
}

export function applyFilters(rows: PortfolioRow[], f: Filters): PortfolioRow[] {
  return rows.filter((r) =>
    (!f.customer || r.customer === f.customer) && (!f.program || r.program === f.program) && (!f.portfolio || r.portfolio === f.portfolio) &&
    (!f.manager || r.manager === f.manager) && (!f.status || r.status === f.status) && (!f.health || r.health === f.health) &&
    (!f.q || `${r.id} ${r.name} ${r.customer}`.toLowerCase().includes(f.q)) &&
    // A project matches a date window when its span (start to the later of target and forecast finish) overlaps it.
    (!f.from || (r.targetDate ?? r.forecastFinish ?? "9999-12-31") >= f.from || (r.forecastFinish ?? "") >= f.from) &&
    (!f.to || (r.startDate ?? "0000-01-01") <= f.to));
}

const sum = (rows: PortfolioRow[], k: keyof PortfolioRow) => rows.reduce((n, r) => n + (r[k] as number), 0);
const count = <T extends string>(rows: PortfolioRow[], k: keyof PortfolioRow, keys: readonly T[]) => Object.fromEntries(keys.map((x) => [x, rows.filter((r) => r[k] === x).length])) as Record<T, number>;

export function summarize(rows: PortfolioRow[]) {
  const people: Record<string, number> = {};
  for (const r of rows) for (const [n, c] of Object.entries(r.assignees)) people[n] = (people[n] ?? 0) + c;
  const managers: Record<string, number> = {};
  for (const r of rows) managers[r.manager] = (managers[r.manager] ?? 0) + 1;
  return {
    projects: rows.length,
    active: rows.filter((r) => ACTIVE.includes(r.status)).length,
    byStatus: count(rows, "status", ["Initiation", "Planning", "Execution", "Closure", "On Hold", "Closed"] as const),
    byHealth: count(rows, "health", ["Green", "Yellow", "Red"] as const),
    averageProgress: rows.length ? Math.round(sum(rows, "progress") / rows.length) : 0,
    milestonesDue: sum(rows, "milestonesDue"), milestonesOverdue: sum(rows, "milestonesOverdue"),
    openRisks: sum(rows, "openRisks"), highRisks: sum(rows, "highRisks"), openIssues: sum(rows, "openIssues"), criticalIssues: sum(rows, "criticalIssues"),
    overdueActions: sum(rows, "overdueActions"), overdueTasks: sum(rows, "overdueTasks"),
    behindSchedule: rows.filter((r) => r.finishVariance !== null && r.finishVariance > 0).length,
    projectsWithoutBaseline: rows.filter((r) => !r.scheduleError && r.baselineFinish === null).length,
    scheduleErrors: rows.filter((r) => r.scheduleError).length,
    managers: Object.entries(managers).sort((a, b) => a[0].localeCompare(b[0])).map(([name, projects]) => ({ name, projects })),
    resources: Object.entries(people).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, tasks]) => ({ name, tasks })),
  };
}

export function hierarchy(rows: PortfolioRow[]) {
  const out: { portfolio: string; programs: { program: string; projects: string[]; summary: ReturnType<typeof summarize> }[]; summary: ReturnType<typeof summarize> }[] = [];
  for (const pf of [...new Set(rows.map((r) => r.portfolio))].sort()) {
    const inPf = rows.filter((r) => r.portfolio === pf);
    const programs = [...new Set(inPf.map((r) => r.program))].sort().map((pg) => {
      const inPg = inPf.filter((r) => r.program === pg);
      return { program: pg, projects: inPg.map((r) => r.id), summary: summarize(inPg) };
    });
    out.push({ portfolio: pf, programs, summary: summarize(inPf) });
  }
  return out;
}

export function registerPortfolio(app: Application, db: Db, wrap: Wrap) {
  // Data-level access: only projects the caller may read (listProjects scopes by role and membership) are ever loaded.
  const load = async (req: Request) => {
    const projects = await listProjects(db, req.user!, "");
    const truncated = projects.length > MAX_PROJECTS;
    const rows: PortfolioRow[] = [];
    for (const p of projects.slice(0, MAX_PROJECTS)) rows.push(await rowFor(db, p));
    return { rows, truncated };
  };
  const options = (rows: PortfolioRow[]) => {
    const u = (k: keyof PortfolioRow) => [...new Set(rows.map((r) => String(r[k])))].sort();
    return { customer: u("customer"), program: u("program"), portfolio: u("portfolio"), manager: u("manager"), status: u("status"), health: u("health") };
  };

  app.get("/api/portfolio", wrap(async (req, res) => {
    const p = parseFilters(req.query);
    if ("error" in p) return res.status(400).json({ error: p.error });
    const { rows, truncated } = await load(req);
    const filtered = applyFilters(rows, p.filters);
    res.json({ generatedAt: new Date().toISOString(), truncated, limit: MAX_PROJECTS, options: options(rows), summary: summarize(filtered), hierarchy: hierarchy(filtered), projects: filtered });
  }));

  app.get("/api/portfolio/export.csv", wrap(async (req, res) => {
    const p = parseFilters(req.query);
    if ("error" in p) return res.status(400).json({ error: p.error });
    const { rows } = await load(req);
    const out = applyFilters(rows, p.filters);
    const head = ["Project", "Name", "Customer", "Portfolio", "Program", "Manager", "Status", "Health", "Progress %", "Start", "Target", "Forecast finish", "Baseline finish", "Finish variance (working days)", "Overdue tasks", "Open risks", "High/critical risks", "Open issues", "Critical issues", "Overdue actions", "Milestones due (30 days)", "Milestones overdue"];
    res.type("text/csv").setHeader("Content-Disposition", 'attachment; filename="portfolio.csv"');
    res.send(toCsv([head, ...out.map((r) => [r.id, r.name, r.customer, r.portfolio, r.program, r.manager, r.status, r.health, r.progress, r.startDate, r.targetDate, r.forecastFinish, r.baselineFinish, r.finishVariance, r.overdueTasks, r.openRisks, r.highRisks, r.openIssues, r.criticalIssues, r.overdueActions, r.milestonesDue, r.milestonesOverdue])]));
  }));
}
