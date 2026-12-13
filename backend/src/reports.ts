import type { Application, Request, RequestHandler, Response } from "express";
import sanitizeHtml from "sanitize-html";
import type { Db } from "./db.js";
import { audit, getProject, toCode } from "./projects.js";
import { sanitizeRich } from "./sanitize.js";
import { buildSchedule } from "./schedule.js";
import { toCsv } from "./scheduleTools.js";
import { milestonesFor, registerItems } from "./registers.js";
import { benefitsData, closureItems, closureState, readiness } from "./closure.js";

type WithProject = (need: "read" | "write", fn: (req: Request, res: Response, id: number) => Promise<unknown>) => RequestHandler;
type Wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => RequestHandler;

export type Table = { caption: string; headers: string[]; rows: string[][] };
export type Section = { key: string; title: string; editable: boolean; narrative: string; notes: string[]; tables: Table[]; missing: string[] };

const today = () => new Date().toISOString().slice(0, 10);
const plain = (html: string) => sanitizeHtml(html, { allowedTags: [], allowedAttributes: {} }).replace(/\s+/g, " ").trim();
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const dash = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : String(v));

export const SECTION_TITLES: Record<string, { title: string; editable: boolean }> = {
  executive_summary: { title: "Executive summary", editable: true },
  overview: { title: "Project overview", editable: false },
  health: { title: "Health", editable: false },
  accomplishments: { title: "Accomplishments", editable: true },
  upcoming: { title: "Upcoming work", editable: false },
  schedule: { title: "Schedule", editable: false },
  milestones: { title: "Milestones", editable: false },
  risks: { title: "Risks", editable: false },
  issues: { title: "Issues", editable: false },
  actions: { title: "Action items", editable: false },
  decisions: { title: "Decisions", editable: false },
  changes: { title: "Change requests", editable: false },
  resources: { title: "Resources", editable: false },
  finances: { title: "Finances", editable: false },
  management_attention: { title: "Management attention", editable: true },
  closure_summary: { title: "Closure summary", editable: true },
  closure_checklist: { title: "Completion checklist", editable: false },
  closure_acceptance: { title: "Customer acceptance", editable: false },
  closure_deliverables: { title: "Final deliverables", editable: false },
  closure_open_items: { title: "Final risks and issues", editable: false },
  closure_lessons: { title: "Lessons learned", editable: false },
  benefits_summary: { title: "Benefits summary", editable: true },
  benefits_table: { title: "Benefits and KPIs", editable: false },
  benefits_measurements: { title: "Benefit measurements", editable: false },
};

export const REPORT_TYPES: { key: string; label: string; available: boolean; sections: string[]; note?: string }[] = [
  { key: "executive_status", label: "Executive Status", available: true, sections: ["executive_summary", "health", "accomplishments", "upcoming", "milestones", "management_attention"] },
  { key: "detailed_status", label: "Detailed Status", available: true, sections: ["executive_summary", "overview", "health", "accomplishments", "upcoming", "schedule", "milestones", "risks", "issues", "actions", "decisions", "changes", "resources", "management_attention"] },
  { key: "milestones", label: "Milestones", available: true, sections: ["milestones"] },
  { key: "risk_issue", label: "Risk/Issue", available: true, sections: ["risks", "issues", "management_attention"] },
  { key: "actions", label: "Actions", available: true, sections: ["actions"] },
  { key: "schedule_performance", label: "Schedule Performance", available: true, sections: ["health", "schedule", "milestones"] },
  { key: "portfolio", label: "Portfolio", available: false, sections: [], note: "Saved portfolio reports are not built yet; the Portfolio dashboard has a CSV export." },
  { key: "closure", label: "Closure", available: true, sections: ["closure_summary", "overview", "closure_checklist", "closure_acceptance", "closure_deliverables", "closure_open_items", "closure_lessons", "benefits_table"] },
  { key: "benefits_realization", label: "Benefits Realization", available: true, sections: ["benefits_summary", "benefits_table", "benefits_measurements"] },
];

type Input = { title: string; type: string; sections: { key: string; narrative: string }[] };

export function parseInput(b: unknown, needTitle: boolean): { error: string } | { input: Input } {
  const o = (b ?? {}) as Record<string, unknown>;
  const type = REPORT_TYPES.find((t) => t.key === o.type);
  if (!type) return { error: "type must be a known report type" };
  if (!type.available) return { error: type.note ?? "report type is not available yet" };
  let title = typeof o.title === "string" ? o.title.trim() : "";
  if (needTitle && !title) return { error: "title is required" };
  if (title.length > 200) return { error: "title must be at most 200 characters" };
  if (!title) title = type.label;
  const list = o.sections === undefined ? type.sections.map((key) => ({ key })) : o.sections;
  if (!Array.isArray(list) || list.length === 0 || list.length > 20) return { error: "sections must be a list of 1-20 sections" };
  const seen = new Set<string>();
  const sections: Input["sections"] = [];
  for (const s of list as Record<string, unknown>[]) {
    const key = typeof s?.key === "string" ? s.key : "";
    if (!SECTION_TITLES[key]) return { error: `unknown section: ${key || "(missing)"}` };
    if (seen.has(key)) return { error: `duplicate section: ${key}` };
    seen.add(key);
    const narrative = s.narrative === undefined || s.narrative === null ? "" : s.narrative;
    if (typeof narrative !== "string" || narrative.length > 50000) return { error: "narrative must be text up to 50000 characters" };
    if (narrative && !SECTION_TITLES[key].editable) return { error: `section ${key} is generated from records and has no narrative` };
    sections.push({ key, narrative: sanitizeRich(narrative) });
  }
  return { input: { title, type: type.key, sections } };
}

export async function buildSections(db: Db, projectId: number, input: Input): Promise<Section[]> {
  const project = await getProject(db, projectId);
  if (!project) return [];
  const sched = await buildSchedule(db, projectId);
  const leaves = sched.tasks.filter((t) => t.computed && !t.computed.isParent);
  const ms = await milestonesFor(db, projectId);
  const reg = async (k: string) => registerItems(db, projectId, k);
  const now = today();

  const regTable = (caption: string, items: Awaited<ReturnType<typeof reg>>, extra: (i: Awaited<ReturnType<typeof reg>>[number]) => string[] = () => [], extraHead: string[] = []): Table => ({
    caption, headers: ["ID", "Title", "Owner", "Status", "Priority", "Date", ...extraHead, "Overdue"],
    rows: items.map((i) => [i.code, i.title, dash(i.owner), i.status, dash(i.priority), dash(i.date), ...extra(i), i.overdue ? "Yes" : ""]),
  });

  const build = async (key: string): Promise<Pick<Section, "notes" | "tables" | "missing">> => {
    const notes: string[] = [];
    const tables: Table[] = [];
    const missing: string[] = [];
    switch (key) {
      case "overview": {
        tables.push({ caption: "Project", headers: ["Field", "Value"], rows: [
          ["Name", project.name], ["Customer", dash(project.customer)], ["Manager", dash(project.manager)], ["Sponsor", dash(project.sponsor)],
          ["Status", project.status], ["Priority", dash(project.priority)], ["Start date", dash(project.startDate)], ["Target date", dash(project.targetDate)],
          ["Program", dash(project.programName)], ["Portfolio", dash(project.portfolioName)],
        ] });
        const d = project.description ? plain(project.description) : "";
        if (d) notes.push(d); else missing.push("Project description has not been entered.");
        if (!project.sponsor) missing.push("Sponsor is not set.");
        break;
      }
      case "health": {
        tables.push({ caption: "Project", headers: ["Measure", "Value"], rows: [["Health", project.health], ["Lifecycle status", project.status], ["Recorded progress", `${project.progress}%`]] });
        if (sched.health) {
          const h = sched.health;
          tables.push({ caption: "Schedule health (calculated)", headers: ["Measure", "Value"], rows: [
            ["Tasks", String(h.total)], ["Completed", String(h.completed)], ["In progress", String(h.inProgress)], ["Not started", String(h.notStarted)],
            ["Overdue", String(h.overdue)], ["On the critical path", String(h.critical)], ["Unassigned", String(h.unassigned)],
            ["Forecast finish", dash(h.projectFinish)], ["Baseline finish", dash(h.baselineFinish)], ["Finish variance (working days)", dash(h.finishVariance)],
          ] });
          if (h.total === 0) missing.push("The schedule has no tasks.");
          if (!h.baselineFinish) missing.push("No baseline has been approved, so variance cannot be reported.");
        } else missing.push(`The schedule could not be calculated: ${sched.errors.map((e) => e.message).join("; ") || "unknown error"}`);
        break;
      }
      case "schedule": {
        if (!sched.health) { missing.push("The schedule could not be calculated."); break; }
        const row = (t: (typeof leaves)[number]) => [String(t.no), t.name, t.computed!.start, t.computed!.finish, dash(t.computed!.totalFloat), `${t.computed!.percent}%`, dash(t.computed!.finishVariance)];
        const head = ["No.", "Task", "Start", "Finish", "Float", "% complete", "Finish variance"];
        tables.push({ caption: "Critical path tasks", headers: head, rows: leaves.filter((t) => t.computed!.critical).map(row) });
        tables.push({ caption: "Overdue tasks", headers: head, rows: leaves.filter((t) => t.computed!.overdue).map(row) });
        notes.push(sched.baselineVersion ? `Variances are measured against baseline v${sched.baselineVersion}.` : "No baseline exists; variances are not available.");
        if (!sched.baselineVersion) missing.push("No baseline has been approved.");
        break;
      }
      case "accomplishments": {
        const done = leaves.filter((t) => t.computed!.status === "Completed" && !t.milestone).sort((a, b) => (b.actualFinish ?? b.computed!.finish).localeCompare(a.actualFinish ?? a.computed!.finish)).slice(0, 10);
        tables.push({ caption: "Recently completed tasks (latest 10)", headers: ["No.", "Task", "Finish"], rows: done.map((t) => [String(t.no), t.name, t.actualFinish ?? t.computed!.finish]) });
        const acts = (await reg("action")).filter((a) => a.status === "Completed").slice(-10);
        tables.push({ caption: "Completed actions (latest 10)", headers: ["ID", "Title", "Owner", "Completed"], rows: acts.map((a) => [a.code, a.title, dash(a.owner), dash(a.fields.completionDate)]) });
        break;
      }
      case "upcoming": {
        const limit = new Date(Date.parse(`${now}T00:00:00Z`) + 14 * 86400000).toISOString().slice(0, 10);
        const next = leaves.filter((t) => t.computed!.status !== "Completed" && t.computed!.start <= limit).sort((a, b) => a.computed!.start.localeCompare(b.computed!.start)).slice(0, 20);
        notes.push(`Incomplete tasks starting on or before ${limit} (next 14 days), up to 20.`);
        tables.push({ caption: "Upcoming and in-flight tasks", headers: ["No.", "Task", "Start", "Finish", "Assigned", "% complete"], rows: next.map((t) => [String(t.no), t.name, t.computed!.start, t.computed!.finish, dash(t.assigned), `${t.computed!.percent}%`]) });
        break;
      }
      case "milestones": {
        tables.push({ caption: "Milestones (shared with Project Schedule)", headers: ["ID", "Milestone", "Owner", "Baseline", "Forecast", "Actual", "Status", "Variance (days)", "Overdue"], rows: ms.map((m) => [m.id, m.name, dash(m.owner), dash(m.baseline), m.forecast, dash(m.actual), m.status, dash(m.variance), m.overdue ? "Yes" : ""]) });
        if (!ms.length) missing.push("No milestones are defined in the schedule.");
        break;
      }
      case "risks": {
        const open = (await reg("risk")).filter((r) => !["Occurred", "Closed"].includes(r.status)).sort((a, b) => (b.severityScore ?? 0) - (a.severityScore ?? 0));
        tables.push(regTable("Open risks (highest severity first)", open, (i) => [dash(i.severity), dash(i.severityScore)], ["Severity", "Score"]));
        if (!open.length) notes.push("No open risks are recorded.");
        break;
      }
      case "issues": {
        const open = (await reg("issue")).filter((i) => !["Resolved", "Closed"].includes(i.status));
        tables.push(regTable("Open issues", open));
        if (!open.length) notes.push("No open issues are recorded.");
        break;
      }
      case "actions": {
        const open = (await reg("action")).filter((i) => !["Completed", "Cancelled"].includes(i.status));
        tables.push(regTable("Open action items", open));
        if (!open.length) notes.push("No open action items are recorded.");
        break;
      }
      case "decisions": tables.push(regTable("Decisions (latest 15)", (await reg("decision")).slice(-15).reverse())); break;
      case "changes": tables.push(regTable("Change requests (latest 15)", (await reg("change_request")).slice(-15).reverse())); break;
      case "resources": {
        const by = new Map<string, { n: number; done: number }>();
        let unassigned = 0;
        for (const t of leaves.filter((x) => !x.milestone)) {
          const who = t.assigned.trim();
          if (!who) { unassigned++; continue; }
          const e = by.get(who) ?? { n: 0, done: 0 };
          e.n++;
          if (t.computed!.status === "Completed") e.done++;
          by.set(who, e);
        }
        tables.push({ caption: "Task assignments", headers: ["Assigned to", "Tasks", "Completed"], rows: [...by].sort((a, b) => a[0].localeCompare(b[0])).map(([w, e]) => [w, String(e.n), String(e.done)]) });
        if (unassigned) notes.push(`${unassigned} task(s) have no assignee.`);
        if (!by.size) missing.push("No tasks have assignees; resource figures are unavailable.");
        notes.push("Effort, capacity and cost per resource are not tracked yet.");
        break;
      }
      case "closure_checklist": {
        const items = await closureItems(db, projectId, "checklist");
        tables.push({ caption: "Checklist", headers: ["ID", "Item", "Status", "Owner", "Date", "Notes"], rows: items.map((i) => [i.code, i.title, i.status, dash(i.owner), dash(i.date), dash(i.notes)]) });
        if (!items.length) missing.push("The completion checklist has no items.");
        break;
      }
      case "closure_acceptance": {
        const s = await closureState(db, projectId);
        tables.push({ caption: "Acceptance and closure", headers: ["Field", "Value"], rows: [
          ["Acceptance status", s.acceptanceStatus], ["Responded by", dash(s.acceptedBy)], ["Acceptance date", dash(s.acceptanceDate)], ["Notes", dash(s.acceptanceNotes)],
          ["Closure date", dash(s.closureDate)], ["Closure approved by", dash(s.closedBy)],
        ] });
        if (!s.acceptanceDate) missing.push("No customer acceptance decision has been recorded.");
        if (!s.closureDate) missing.push("Closure has not been approved.");
        break;
      }
      case "closure_deliverables": {
        const items = await closureItems(db, projectId, "deliverable");
        tables.push({ caption: "Deliverables", headers: ["ID", "Deliverable", "Status", "Owner", "Due", "Notes"], rows: items.map((i) => [i.code, i.title, i.status, dash(i.owner), dash(i.date), dash(i.notes)]) });
        const out = items.filter((i) => ["Outstanding", "Delivered"].includes(i.status));
        if (out.length) notes.push(`${out.length} deliverable(s) are not yet accepted or waived.`);
        if (!items.length) missing.push("No final deliverables are recorded.");
        break;
      }
      case "closure_open_items": {
        const r = await readiness(db, projectId);
        tables.push({ caption: "Open risks", headers: ["ID", "Title", "Severity"], rows: r.openRisks.map((x) => [x.code, x.title, dash(x.severity)]) });
        tables.push({ caption: "Open issues", headers: ["ID", "Title", "Priority"], rows: r.openIssues.map((x) => [x.code, x.title, dash(x.priority)]) });
        break;
      }
      case "closure_lessons": {
        const items = await closureItems(db, projectId, "lesson");
        tables.push({ caption: "Lessons", headers: ["ID", "Category", "Lesson", "Recommendation", "Owner"], rows: items.map((i) => [i.code, i.status, i.title, dash(i.detail), dash(i.owner)]) });
        if (!items.length) missing.push("No lessons learned have been recorded.");
        break;
      }
      case "benefits_table": {
        const bs = await benefitsData(db, projectId);
        tables.push({ caption: "Benefits", headers: ["ID", "KPI", "Unit", "Baseline", "Target", "Latest actual", "Measured on", "Months measured", "Status", "Owner"], rows: bs.map((b) => [b.code, b.kpi, dash(b.unit), dash(b.baseline), dash(b.target), dash(b.latest?.actual), dash(b.latest?.measuredOn), `${b.monthsMeasured} of ${b.requiredMonths}`, b.status, dash(b.owner)]) });
        if (!bs.length) missing.push("No benefits or KPIs are defined.");
        for (const b of bs) {
          if (b.baseline === null || b.target === null) missing.push(`${b.code}: baseline or target is missing.`);
          if (!b.monitoringComplete) missing.push(`${b.code}: measured in ${b.monthsMeasured} of ${b.requiredMonths} required months.`);
        }
        break;
      }
      case "benefits_measurements": {
        const bs = await benefitsData(db, projectId);
        tables.push({ caption: "Measurements", headers: ["ID", "KPI", "Measured on", "Actual", "Comments"], rows: bs.flatMap((b) => b.measurements.map((m) => [b.code, b.kpi, m.measuredOn, String(m.actual), dash(m.comments)])) });
        if (!bs.some((b) => b.measurements.length)) missing.push("No measurements have been recorded.");
        break;
      }
      case "finances":
        notes.push("Not available.");
        missing.push("Financial data (budget, cost, forecast) is not tracked by this application yet, so no figures are reported.");
        break;
      case "management_attention": {
        const risks = (await reg("risk")).filter((r) => !["Occurred", "Closed"].includes(r.status) && (r.severity === "High" || r.severity === "Critical"));
        const issues = (await reg("issue")).filter((i) => !["Resolved", "Closed"].includes(i.status) && i.priority === "Critical");
        const acts = (await reg("action")).filter((a) => a.overdue);
        const items: string[] = [];
        for (const r of risks) items.push(`Risk ${r.code} (${r.severity}): ${r.title}`);
        for (const i of issues) items.push(`Critical issue ${i.code}: ${i.title}`);
        for (const a of acts) items.push(`Overdue action ${a.code}: ${a.title} (due ${a.date})`);
        for (const m of ms.filter((x) => x.overdue)) items.push(`Overdue milestone ${m.id}: ${m.name}`);
        if (sched.health && sched.health.overdue) items.push(`${sched.health.overdue} overdue schedule task(s).`);
        if (!sched.health) items.push("The schedule has errors and could not be calculated.");
        tables.push({ caption: "Items detected from current records", headers: ["Item"], rows: items.map((x) => [x]) });
        if (!items.length) notes.push("No items were detected automatically. This does not replace the project manager's judgment.");
        break;
      }
    }
    return { notes, tables, missing };
  };

  const out: Section[] = [];
  for (const s of input.sections) {
    const meta = SECTION_TITLES[s.key];
    const built = await build(s.key);
    if (meta.editable && !plain(s.narrative)) built.missing.push("No narrative has been written; a person must write or review it.");
    out.push({ key: s.key, title: meta.title, editable: meta.editable, narrative: s.narrative, ...built });
  }
  return out;
}

export function renderSection(s: Section): string {
  const parts = [`<h2>${esc(s.title)}</h2>`];
  if (s.narrative) parts.push(`<div class="narrative">${s.narrative}</div>`);
  for (const n of s.notes) parts.push(`<p>${esc(n)}</p>`);
  for (const t of s.tables) {
    parts.push(`<h3>${esc(t.caption)}</h3>`);
    if (!t.rows.length) { parts.push("<p><em>None.</em></p>"); continue; }
    parts.push(`<table border="1" cellspacing="0" cellpadding="4"><thead><tr>${t.headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${t.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`);
  }
  if (s.missing.length) parts.push(`<div class="missing"><strong>Data gaps:</strong><ul>${s.missing.map((m) => `<li>${esc(m)}</li>`).join("")}</ul></div>`);
  return parts.join("\n");
}

export const renderDocument = (meta: { title: string; project: string; version: number; status: string; generatedAt: string; generatedBy: string }, sections: Section[]) =>
  `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(meta.title)}</title>` +
  `<style>body{font-family:Calibri,Arial,sans-serif;font-size:11pt}table{border-collapse:collapse;width:100%}th{background:#e8eef5;text-align:left}.missing{border:1px solid #c58b00;padding:6px;margin:8px 0}</style></head><body>` +
  `<h1>${esc(meta.title)}</h1><p>${esc(meta.project)} &middot; Version ${meta.version} (${esc(meta.status)}) &middot; Generated ${esc(meta.generatedAt)} by ${esc(meta.generatedBy)}</p>` +
  sections.map(renderSection).join("\n") + `</body></html>`;

export const sectionsToCsv = (sections: Section[]) => {
  const rows: unknown[][] = [];
  for (const s of sections) {
    rows.push([s.title]);
    for (const t of s.tables) { rows.push([t.caption]); rows.push(t.headers); rows.push(...t.rows); }
    for (const m of s.missing) rows.push(["Data gap", m]);
    rows.push([]);
  }
  return toCsv(rows);
};

type VersionRow = { version: number; status: string; sections: string; generated_at: Date; generated_by: string; published_at: Date | null; published_by: string | null };

export function registerReports(app: Application, db: Db, withProject: WithProject, wrap: Wrap) {
  const base = "/api/projects/:id";
  const withHtml = (sections: Section[]) => sections.map((s) => ({ ...s, html: renderSection(s) }));

  app.get("/api/report-types", wrap(async (_req, res) => res.json({ types: REPORT_TYPES, sections: Object.entries(SECTION_TITLES).map(([key, v]) => ({ key, ...v })) })));

  app.post(`${base}/reports/preview`, withProject("read", async (req, res, id) => {
    const p = parseInput(req.body, false);
    if ("error" in p) return res.status(400).json({ error: p.error });
    res.json({ title: p.input.title, type: p.input.type, generatedAt: new Date().toISOString(), sections: withHtml(await buildSections(db, id, p.input)) });
  }));

  // ---- Templates: a saved selection and order of sections (narrative text is not stored) ----
  const listTemplates = async (id: number) =>
    (await db.query<{ id: number; name: string; type: string; sections: string }>(`SELECT id, name, type, sections FROM report_templates WHERE project_id = $1 ORDER BY id`, [id])).rows
      .map((r) => ({ id: r.id, name: r.name, type: r.type, sections: JSON.parse(r.sections) as string[] }));

  app.get(`${base}/report-templates`, withProject("read", async (_req, res, id) => res.json(await listTemplates(id))));

  app.post(`${base}/report-templates`, withProject("write", async (req, res, id) => {
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    if (!name || name.length > 100) return res.status(400).json({ error: "name is required (up to 100 characters)" });
    const p = parseInput({ type: req.body?.type, sections: Array.isArray(req.body?.sections) ? req.body.sections.map((s: { key?: string }) => ({ key: s?.key })) : req.body?.sections }, false);
    if ("error" in p) return res.status(400).json({ error: p.error });
    if ((await listTemplates(id)).some((t) => t.name.toLowerCase() === name.toLowerCase())) return res.status(409).json({ error: "A template with that name already exists" });
    await db.query(`INSERT INTO report_templates (project_id, name, type, sections, created_by) VALUES ($1,$2,$3,$4,$5)`, [id, name, p.input.type, JSON.stringify(p.input.sections.map((s) => s.key)), req.user!.id]);
    await audit(db, req.user!.id, "create-report-template", "project", toCode(id), name);
    res.status(201).json(await listTemplates(id));
  }));

  app.delete(`${base}/report-templates/:tid`, withProject("write", async (req, res, id) => {
    const r = await db.query(`DELETE FROM report_templates WHERE id = $1 AND project_id = $2 RETURNING id`, [Number(req.params.tid), id]);
    if (!r.rows.length) return res.status(404).json({ error: "Template not found" });
    await audit(db, req.user!.id, "delete-report-template", "project", toCode(id), String(req.params.tid));
    res.json(await listTemplates(id));
  }));

  // ---- Saved reports and immutable versions ----
  const metaOf = async (id: number, no: number) =>
    (await db.query<{ id: number; report_no: number; title: string; type: string; created_at: Date }>(`SELECT id, report_no, title, type, created_at FROM reports WHERE project_id = $1 AND report_no = $2`, [id, no])).rows[0];
  const versionsOf = async (reportId: number) =>
    (await db.query<VersionRow>(
      `SELECT v.version, v.status, v.sections, v.generated_at, g.display_name AS generated_by, v.published_at, p.display_name AS published_by
       FROM report_versions v JOIN users g ON g.id = v.generated_by LEFT JOIN users p ON p.id = v.published_by WHERE v.report_id = $1 ORDER BY v.version`, [reportId])).rows;
  const summary = (v: VersionRow) => ({
    version: v.version, status: v.status, generatedAt: new Date(v.generated_at).toISOString(), generatedBy: v.generated_by,
    publishedAt: v.published_at ? new Date(v.published_at).toISOString() : null, publishedBy: v.published_by,
    dataGaps: (JSON.parse(v.sections) as Section[]).reduce((n, s) => n + s.missing.length, 0),
  });
  const detail = (v: VersionRow) => ({ ...summary(v), sections: withHtml(JSON.parse(v.sections) as Section[]) });

  async function addVersion(id: number, reportId: number, userId: number, input: Input) {
    const sections = await buildSections(db, id, input);
    const max = await db.query<{ m: number | null }>(`SELECT MAX(version) AS m FROM report_versions WHERE report_id = $1`, [reportId]);
    const version = (max.rows[0]?.m ?? 0) + 1;
    await db.query(`INSERT INTO report_versions (report_id, version, status, sections, generated_by) VALUES ($1,$2,'Draft',$3,$4)`, [reportId, version, JSON.stringify(sections), userId]);
    return version;
  }

  app.get(`${base}/reports`, withProject("read", async (_req, res, id) => {
    const rows = (await db.query<{ id: number; report_no: number; title: string; type: string; created_at: Date }>(`SELECT id, report_no, title, type, created_at FROM reports WHERE project_id = $1 ORDER BY report_no DESC`, [id])).rows;
    const out = [];
    for (const r of rows) {
      const vs = (await versionsOf(r.id)).map(summary);
      out.push({ no: r.report_no, code: `RPT-${String(r.report_no).padStart(3, "0")}`, title: r.title, type: r.type, createdAt: new Date(r.created_at).toISOString(), latest: vs.at(-1) ?? null, versions: vs.length });
    }
    res.json(out);
  }));

  app.post(`${base}/reports`, withProject("write", async (req, res, id) => {
    const p = parseInput(req.body, true);
    if ("error" in p) return res.status(400).json({ error: p.error });
    const max = await db.query<{ m: number | null }>(`SELECT MAX(report_no) AS m FROM reports WHERE project_id = $1`, [id]);
    const no = (max.rows[0]?.m ?? 0) + 1;
    const ins = await db.query<{ id: number }>(`INSERT INTO reports (project_id, report_no, title, type, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [id, no, p.input.title, p.input.type, req.user!.id]);
    await addVersion(id, ins.rows[0].id, req.user!.id, p.input);
    await audit(db, req.user!.id, "create-report", "project", toCode(id), `RPT-${no}`);
    res.status(201).json({ no, code: `RPT-${String(no).padStart(3, "0")}` });
  }));

  app.get(`${base}/reports/:no`, withProject("read", async (req, res, id) => {
    const r = await metaOf(id, Number(req.params.no));
    if (!r) return res.status(404).json({ error: "Report not found" });
    res.json({ no: r.report_no, code: `RPT-${String(r.report_no).padStart(3, "0")}`, title: r.title, type: r.type, versions: (await versionsOf(r.id)).map(summary) });
  }));

  app.post(`${base}/reports/:no/versions`, withProject("write", async (req, res, id) => {
    const r = await metaOf(id, Number(req.params.no));
    if (!r) return res.status(404).json({ error: "Report not found" });
    const p = parseInput({ ...req.body, type: r.type, title: r.title }, true);
    if ("error" in p) return res.status(400).json({ error: p.error });
    const version = await addVersion(id, r.id, req.user!.id, p.input);
    await audit(db, req.user!.id, "create-report-version", "project", toCode(id), `RPT-${r.report_no} v${version}`);
    res.status(201).json({ version });
  }));

  const loadVersion = async (id: number, no: number, v: number) => {
    const r = await metaOf(id, no);
    if (!r) return null;
    const row = (await versionsOf(r.id)).find((x) => x.version === v);
    return row ? { r, row } : null;
  };

  app.get(`${base}/reports/:no/versions/:v`, withProject("read", async (req, res, id) => {
    const f = await loadVersion(id, Number(req.params.no), Number(req.params.v));
    if (!f) return res.status(404).json({ error: "Report version not found" });
    res.json({ title: f.r.title, type: f.r.type, ...detail(f.row) });
  }));

  app.post(`${base}/reports/:no/versions/:v/publish`, withProject("write", async (req, res, id) => {
    const f = await loadVersion(id, Number(req.params.no), Number(req.params.v));
    if (!f) return res.status(404).json({ error: "Report version not found" });
    if (req.body?.reviewed !== true) return res.status(400).json({ error: "Publishing requires confirmation that a person has reviewed the report (reviewed: true)" });
    if (f.row.status === "Published") return res.status(409).json({ error: "This version is already published" });
    await db.query(`UPDATE report_versions SET status = 'Published', published_by = $1, published_at = now() WHERE report_id = $2 AND version = $3`, [req.user!.id, f.r.id, f.row.version]);
    await audit(db, req.user!.id, "publish-report", "project", toCode(id), `RPT-${f.r.report_no} v${f.row.version}`);
    res.json(summary((await versionsOf(f.r.id)).find((x) => x.version === f.row.version)!));
  }));

  app.get(`${base}/reports/:no/versions/:v/export/:format`, withProject("read", async (req, res, id) => {
    const f = await loadVersion(id, Number(req.params.no), Number(req.params.v));
    if (!f) return res.status(404).json({ error: "Report version not found" });
    const sections = JSON.parse(f.row.sections) as Section[];
    const project = await getProject(db, id);
    const s = summary(f.row);
    const name = `${toCode(id)}-RPT-${f.r.report_no}-v${f.row.version}`;
    const format = req.params.format;
    if (format === "csv") {
      res.type("text/csv").setHeader("Content-Disposition", `attachment; filename="${name}.csv"`);
      return res.send(sectionsToCsv(sections));
    }
    if (format !== "html" && format !== "doc") return res.status(404).json({ error: "format must be html, doc or csv" });
    const doc = renderDocument({ title: f.r.title, project: `${toCode(id)} ${project?.name ?? ""}`, version: f.row.version, status: s.status, generatedAt: s.generatedAt, generatedBy: s.generatedBy }, sections);
    if (format === "doc") res.type("application/msword").setHeader("Content-Disposition", `attachment; filename="${name}.doc"`);
    else res.type("text/html");
    res.send(doc);
  }));
}
