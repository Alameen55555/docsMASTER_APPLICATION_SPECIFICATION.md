import type { Application, Request, RequestHandler, Response } from "express";
import type { Db } from "./db.js";
import { audit, getProject, PRIORITIES, toCode } from "./projects.js";
import { SCHEDULE_TEMPLATES, buildImport, templateRows, toCsv } from "./scheduleTools.js";
import { compute, formatPredecessors, health, isValidDate, parsePredecessors, validate, validateCalendar, type Calendar, type Dep, type Issue, type TaskInput } from "./engine.js";

type Need = "read" | "write";
type WithProject = (need: Need, fn: (req: Request, res: Response, id: number) => Promise<unknown>) => RequestHandler;

export interface Row {
  no: number;
  parentNo: number | null;
  position: number;
  name: string;
  duration: number;
  start: string | null;
  mode: "auto" | "manual";
  milestone: boolean;
  percent: number;
  priority: string;
  assigned: string;
  notes: string;
  actualStart: string | null;
  actualFinish: string | null;
  deps: Dep[];
}

const DEFAULT_CAL: Calendar = { workdays: [1, 2, 3, 4, 5], holidays: [] };
const today = () => new Date().toISOString().slice(0, 10);

export async function loadCalendar(db: Db, projectId: number): Promise<Calendar> {
  const c = await db.query<{ workdays: string }>(`SELECT workdays FROM project_calendars WHERE project_id = $1`, [projectId]);
  const h = await db.query<{ day: string }>(`SELECT day FROM calendar_holidays WHERE project_id = $1 ORDER BY day`, [projectId]);
  const workdays = c.rows[0] ? c.rows[0].workdays.split(",").filter(Boolean).map(Number) : DEFAULT_CAL.workdays;
  return { workdays, holidays: h.rows.map((r) => r.day) };
}

async function loadRows(db: Db, projectId: number): Promise<Row[]> {
  const t = await db.query<{
    task_no: number; parent_no: number | null; position: number; name: string; duration: number; start_date: string | null;
    mode: string; is_milestone: boolean; percent_complete: number; priority: string; assigned_to: string; notes: string;
    actual_start: string | null; actual_finish: string | null;
  }>(`SELECT task_no, parent_no, position, name, duration, start_date, mode, is_milestone, percent_complete, priority, assigned_to, notes, actual_start, actual_finish FROM tasks WHERE project_id = $1 AND archived_at IS NULL ORDER BY task_no`, [projectId]);
  const d = await db.query<{ task_no: number; predecessor_no: number; type: string; lag: number }>(
    `SELECT task_no, predecessor_no, type, lag FROM task_dependencies WHERE project_id = $1 ORDER BY id`, [projectId]);
  return t.rows.map((r) => ({
    no: r.task_no, parentNo: r.parent_no, position: r.position, name: r.name, duration: r.duration, start: r.start_date,
    mode: r.mode === "manual" ? "manual" : "auto", milestone: r.is_milestone, percent: r.percent_complete, priority: r.priority,
    assigned: r.assigned_to ?? "", notes: r.notes ?? "", actualStart: r.actual_start, actualFinish: r.actual_finish,
    deps: d.rows.filter((x) => x.task_no === r.task_no).map((x) => ({ predecessor: x.predecessor_no, type: x.type as Dep["type"], lag: x.lag })),
  }));
}

const toInput = (r: Row): TaskInput => ({
  no: r.no, parentNo: r.parentNo, position: r.position, duration: r.milestone ? 0 : r.duration, start: r.start,
  mode: r.mode, milestone: r.milestone, percent: r.percent, deps: r.deps,
});

async function persist(db: Db, projectId: number, before: Row[], after: Row[]) {
  const had = new Set(before.map((r) => r.no));
  const keep = new Set(after.map((r) => r.no));
  for (const r of before) {
    if (!keep.has(r.no)) await db.query(`UPDATE tasks SET archived_at = now(), updated_at = now() WHERE project_id = $1 AND task_no = $2`, [projectId, r.no]);
  }
  for (const r of after) {
    const vals = [r.parentNo, r.position, r.name, r.duration, r.start, r.mode, r.milestone, r.percent, r.priority, r.assigned, r.notes, r.actualStart, r.actualFinish, projectId, r.no];
    if (had.has(r.no)) {
      await db.query(
        `UPDATE tasks SET parent_no=$1, position=$2, name=$3, duration=$4, start_date=$5, mode=$6, is_milestone=$7, percent_complete=$8, priority=$9, assigned_to=$10, notes=$11, actual_start=$12, actual_finish=$13, updated_at=now() WHERE project_id=$14 AND task_no=$15`, vals);
    } else {
      await db.query(
        `INSERT INTO tasks (parent_no, position, name, duration, start_date, mode, is_milestone, percent_complete, priority, assigned_to, notes, actual_start, actual_finish, project_id, task_no, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,now(),now())`, vals);
    }
  }
  await db.query(`DELETE FROM task_dependencies WHERE project_id = $1`, [projectId]);
  for (const r of after) {
    for (const d of r.deps) {
      await db.query(`INSERT INTO task_dependencies (project_id, task_no, predecessor_no, type, lag) VALUES ($1,$2,$3,$4,$5)`, [projectId, r.no, d.predecessor, d.type, d.lag]);
    }
  }
}

// Renumber sibling positions, and give childless non-milestone tasks a valid duration.
function normalize(rows: Row[]) {
  const groups = new Map<number | null, Row[]>();
  for (const r of rows) groups.set(r.parentNo, [...(groups.get(r.parentNo) ?? []), r]);
  for (const g of groups.values()) g.sort((a, b) => a.position - b.position || a.no - b.no).forEach((r, i) => (r.position = i + 1));
  const parents = new Set(rows.map((r) => r.parentNo).filter((x): x is number => x !== null));
  for (const r of rows) if (!parents.has(r.no) && !r.milestone && r.duration < 1) r.duration = 1;
}

const subtree = (rows: Row[], no: number): number[] => {
  const out = [no];
  for (const c of rows.filter((r) => r.parentNo === no)) out.push(...subtree(rows, c.no));
  return out;
};

async function baselineTasks(db: Db, projectId: number, version?: number) {
  const q = version
    ? await db.query<{ snapshot: string; version: number }>(`SELECT snapshot, version FROM project_baselines WHERE project_id = $1 AND version = $2`, [projectId, version])
    : await db.query<{ snapshot: string; version: number }>(`SELECT snapshot, version FROM project_baselines WHERE project_id = $1 ORDER BY version DESC`, [projectId]);
  const row = q.rows[0];
  if (!row) return { version: null as number | null, tasks: [] as { no: number; start: string; finish: string }[] };
  const snap = JSON.parse(row.snapshot) as { schedule?: { tasks?: { no: number; start: string; finish: string }[] } | null };
  return { version: row.version, tasks: snap.schedule?.tasks ?? [] };
}

export async function buildSchedule(db: Db, projectId: number, baselineVersion?: number) {
  const rows = await loadRows(db, projectId);
  const calendar = await loadCalendar(db, projectId);
  const project = await getProject(db, projectId);
  const projectStart = project?.startDate && isValidDate(project.startDate) ? project.startDate : today();
  const bl = await baselineTasks(db, projectId, baselineVersion);
  const result = compute(rows.map(toInput), calendar, { projectStart, today: today(), baseline: bl.tasks });
  const computed = new Map(result.tasks.map((c) => [c.no, c]));
  const names = new Map(rows.map((r) => [r.no, r.name]));
  const succ = new Map<number, number[]>();
  for (const r of rows) for (const d of r.deps) succ.set(d.predecessor, [...(succ.get(d.predecessor) ?? []), r.no]);
  const tasks = rows
    .map((r) => ({
      ...r,
      predecessors: formatPredecessors(r.deps),
      successors: (succ.get(r.no) ?? []).sort((a, b) => a - b),
      predecessorNames: r.deps.map((d) => names.get(d.predecessor) ?? ""),
      computed: computed.get(r.no) ?? null,
    }));
  const hl = result.ok
    ? health(result, {
        assigned: new Map(rows.map((r) => [r.no, r.assigned.trim() !== ""])),
        milestones: new Set(rows.filter((r) => r.milestone).map((r) => r.no)),
        today: today(),
        baselineFinish: bl.tasks.length ? bl.tasks.map((b) => b.finish).sort().at(-1) ?? null : null,
        calendar,
      })
    : null;
  return { projectStart, calendar, tasks, errors: result.errors, health: hl, baselineVersion: bl.version };
}

export async function scheduleSnapshot(db: Db, projectId: number) {
  const s = await buildSchedule(db, projectId);
  return {
    projectStart: s.projectStart,
    tasks: s.tasks.filter((t) => t.computed).map((t) => ({ no: t.no, name: t.name, start: t.computed!.start, finish: t.computed!.finish, duration: t.computed!.duration })),
  };
}

const fail = (message: string): never => { throw Object.assign(new Error(message), { status: 400 }); };

function parseFields(b: Record<string, unknown>, partial: boolean) {
  const out: Partial<Row> & { predecessors?: string } = {};
  const has = (k: string) => b[k] !== undefined;
  if (has("name")) {
    if (typeof b.name !== "string" || !b.name.trim() || b.name.length > 300) fail("name must be 1-300 characters");
    out.name = (b.name as string).trim();
  } else if (!partial) out.name = "New task";
  if (has("duration")) {
    if (!Number.isInteger(b.duration) || (b.duration as number) < 0 || (b.duration as number) > 5000) fail("duration must be a whole number of working days (0-5000)");
    out.duration = b.duration as number;
  }
  if (has("start")) {
    if (b.start !== null && b.start !== "" && !isValidDate(b.start)) fail("start must be a valid date (YYYY-MM-DD)");
    out.start = b.start ? (b.start as string) : null;
  }
  if (has("mode")) {
    if (b.mode !== "auto" && b.mode !== "manual") fail("mode must be auto or manual");
    out.mode = b.mode as "auto" | "manual";
  }
  if (has("milestone")) {
    if (typeof b.milestone !== "boolean") fail("milestone must be boolean");
    out.milestone = b.milestone as boolean;
  }
  if (has("percent")) {
    if (!Number.isInteger(b.percent) || (b.percent as number) < 0 || (b.percent as number) > 100) fail("percent must be 0-100");
    out.percent = b.percent as number;
  }
  if (has("priority")) {
    if (typeof b.priority !== "string" || !PRIORITIES.includes(b.priority)) fail(`priority must be one of ${PRIORITIES.join(", ")}`);
    out.priority = b.priority as string;
  }
  if (has("assigned")) {
    if (typeof b.assigned !== "string" || b.assigned.length > 200) fail("assigned must be text up to 200 characters");
    out.assigned = b.assigned as string;
  }
  if (has("notes")) {
    if (typeof b.notes !== "string" || b.notes.length > 4000) fail("notes must be text up to 4000 characters");
    out.notes = b.notes as string;
  }
  for (const k of ["actualStart", "actualFinish"] as const) {
    if (has(k)) {
      if (b[k] !== null && b[k] !== "" && !isValidDate(b[k])) fail(`${k === "actualStart" ? "actual start" : "actual finish"} must be a valid date (YYYY-MM-DD)`);
      out[k] = b[k] ? (b[k] as string) : null;
    }
  }
  if (has("predecessors")) {
    if (typeof b.predecessors !== "string") fail("predecessors must be text such as \"3, 4SS+2\"");
    out.predecessors = b.predecessors as string;
  }
  return out;
}

export function registerSchedule(app: Application, db: Db, withProject: WithProject) {
  const base = "/api/projects/:id";

  const issuesMessage = (issues: Issue[]) => issues.map((i) => (i.task ? `Task ${i.task}: ${i.message}` : i.message));

  // Applies `fn` to an in-memory copy, validates the whole schedule, and only then persists.
  async function mutate(req: Request, res: Response, id: number, action: string, fn: (rows: Row[], nextNo: number) => string | void, dry?: (rows: Row[]) => object) {
    const before = await loadRows(db, id);
    const after: Row[] = before.map((r) => ({ ...r, deps: r.deps.map((d) => ({ ...d })) }));
    const max = await db.query<{ m: number | null }>(`SELECT MAX(task_no) AS m FROM tasks WHERE project_id = $1`, [id]);
    let note: string | void;
    try {
      note = fn(after, (max.rows[0]?.m ?? 0) + 1);
    } catch (e) {
      const err = e as { status?: number; message: string };
      if (err.status === 400) return res.status(400).json({ error: err.message });
      throw e;
    }
    if (typeof note === "string" && note.startsWith("!")) return res.status(400).json({ error: note.slice(1) });
    normalize(after);
    const cal = await loadCalendar(db, id);
    const issues = validate(after.map(toInput), cal);
    const dateIssues = after.filter((r) => r.actualStart && r.actualFinish && r.actualFinish < r.actualStart).map((r) => `Task ${r.no}: actual finish is before actual start`);
    if (issues.length || dateIssues.length) return res.status(400).json({ error: "Schedule change rejected", issues: [...issuesMessage(issues), ...dateIssues] });
    if (dry) return res.json({ ok: true, ...dry(after) });
    await persist(db, id, before, after);
    // History: field-level changes for tasks present before and after.
    const prior = new Map(before.map((r) => [r.no, r]));
    const fields: (keyof Row)[] = ["name", "duration", "start", "mode", "milestone", "percent", "priority", "assigned", "notes", "parentNo", "actualStart", "actualFinish"];
    for (const r of after) {
      const p = prior.get(r.no);
      if (!p) continue;
      const changes: [string, string, string][] = [];
      for (const f of fields) if (String(p[f] ?? "") !== String(r[f] ?? "")) changes.push([f, String(p[f] ?? ""), String(r[f] ?? "")]);
      if (formatPredecessors(p.deps) !== formatPredecessors(r.deps)) changes.push(["predecessors", formatPredecessors(p.deps), formatPredecessors(r.deps)]);
      for (const [f, o, n] of changes) {
        await db.query(`INSERT INTO task_history (project_id, task_no, field, old_value, new_value, actor_id, at) VALUES ($1,$2,$3,$4,$5,$6,now())`, [id, r.no, f, o, n, req.user!.id]);
      }
    }
    await audit(db, req.user!.id, action, "project", toCode(id), typeof note === "string" ? note : undefined);
    res.json(await buildSchedule(db, id));
  }

  const taskNo = (req: Request) => Number(req.params.no);
  const find = (rows: Row[], no: number) => rows.find((r) => r.no === no) ?? fail(`Task ${no} not found`);
  const siblings = (rows: Row[], t: Row) => rows.filter((r) => r.parentNo === t.parentNo).sort((a, b) => a.position - b.position);

  app.get(`${base}/schedule`, withProject("read", async (req, res, id) => {
    const v = req.query.baseline ? Number(req.query.baseline) : undefined;
    if (v !== undefined && !Number.isInteger(v)) return res.status(400).json({ error: "baseline must be a version number" });
    res.json(await buildSchedule(db, id, v));
  }));

  app.post(`${base}/tasks`, withProject("write", async (req, res, id) => {
    const f = (() => { try { return parseFields(req.body ?? {}, false); } catch (e) { return e as Error; } })();
    if (f instanceof Error) return res.status(400).json({ error: f.message });
    const afterNo = req.body?.afterNo ?? null;
    const parentNo = req.body?.parentNo ?? null;
    if (afterNo !== null && !Number.isInteger(afterNo)) return res.status(400).json({ error: "afterNo must be a task number" });
    if (parentNo !== null && !Number.isInteger(parentNo)) return res.status(400).json({ error: "parentNo must be a task number" });
    await mutate(req, res, id, "create-task", (rows, nextNo) => {
      let parent: number | null = parentNo;
      let position = Number.MAX_SAFE_INTEGER;
      if (afterNo !== null) {
        const a = find(rows, afterNo);
        parent = a.parentNo;
        position = a.position + 0.5;
      } else if (parent !== null) find(rows, parent);
      const { predecessors, ...own } = f;
      let deps: Dep[] = [];
      if (predecessors) {
        const p = parsePredecessors(predecessors);
        if (p.error) fail(p.error);
        deps = p.deps;
      }
      rows.push({
        no: nextNo, parentNo: parent, position, name: "New task", duration: 1, start: null, mode: "auto", milestone: false,
        percent: 0, priority: "Medium", assigned: "", notes: "", actualStart: null, actualFinish: null, ...own, deps,
      } as Row);
      return `task ${nextNo}`;
    });
  }));

  app.patch(`${base}/tasks/:no`, withProject("write", async (req, res, id) => {
    const f = (() => { try { return parseFields(req.body ?? {}, true); } catch (e) { return e as Error; } })();
    if (f instanceof Error) return res.status(400).json({ error: f.message });
    await mutate(req, res, id, "update-task", (rows) => {
      const t = find(rows, taskNo(req));
      const { predecessors, ...own } = f;
      Object.assign(t, own);
      if (t.milestone) t.duration = 0;
      else if (own.milestone === false && t.duration < 1) t.duration = 1;
      if (predecessors !== undefined) {
        const p = parsePredecessors(predecessors);
        if (p.error) fail(p.error);
        t.deps = p.deps;
      }
      return `task ${t.no}`;
    });
  }));

  app.delete(`${base}/tasks/:no`, withProject("write", async (req, res, id) => {
    await mutate(req, res, id, "delete-task", (rows) => {
      find(rows, taskNo(req));
      const gone = new Set(subtree(rows, taskNo(req)));
      for (let i = rows.length - 1; i >= 0; i--) if (gone.has(rows[i].no)) rows.splice(i, 1);
      for (const r of rows) r.deps = r.deps.filter((d) => !gone.has(d.predecessor));
      return `task ${taskNo(req)} (${gone.size} removed)`;
    });
  }));

  app.post(`${base}/tasks/:no/duplicate`, withProject("write", async (req, res, id) => {
    await mutate(req, res, id, "duplicate-task", (rows, nextNo) => {
      const src = find(rows, taskNo(req));
      const nos = subtree(rows, src.no);
      const map = new Map(nos.map((n, i) => [n, nextNo + i]));
      const copies: Row[] = nos.map((n) => {
        const o = find(rows, n);
        return {
          ...o, no: map.get(n)!, parentNo: n === src.no ? o.parentNo : map.get(o.parentNo!) ?? o.parentNo,
          position: n === src.no ? o.position + 0.5 : o.position,
          name: n === src.no ? `${o.name} (copy)`.slice(0, 300) : o.name, percent: 0, actualStart: null, actualFinish: null,
          deps: o.deps.map((d) => ({ ...d, predecessor: map.get(d.predecessor) ?? d.predecessor })),
        };
      });
      rows.push(...copies);
      return `task ${src.no}`;
    });
  }));

  app.post(`${base}/tasks/:no/indent`, withProject("write", async (req, res, id) => {
    await mutate(req, res, id, "indent-task", (rows) => {
      const t = find(rows, taskNo(req));
      const sib = siblings(rows, t);
      const i = sib.indexOf(t);
      if (i === 0) return "!A task needs a preceding sibling to indent under";
      const target = sib[i - 1];
      t.parentNo = target.no;
      t.position = Number.MAX_SAFE_INTEGER;
      return `task ${t.no}`;
    });
  }));

  app.post(`${base}/tasks/:no/outdent`, withProject("write", async (req, res, id) => {
    await mutate(req, res, id, "outdent-task", (rows) => {
      const t = find(rows, taskNo(req));
      if (t.parentNo === null) return "!Task is already at the top level";
      const parent = find(rows, t.parentNo);
      t.parentNo = parent.parentNo;
      t.position = parent.position + 0.5;
      return `task ${t.no}`;
    });
  }));

  for (const dir of ["up", "down"] as const) {
    app.post(`${base}/tasks/:no/move-${dir}`, withProject("write", async (req, res, id) => {
      await mutate(req, res, id, "move-task", (rows) => {
        const t = find(rows, taskNo(req));
        const sib = siblings(rows, t);
        const i = sib.indexOf(t);
        const other = sib[dir === "up" ? i - 1 : i + 1];
        if (!other) return `!Task cannot move ${dir}`;
        [t.position, other.position] = [other.position, t.position];
        return `task ${t.no} ${dir}`;
      });
    }));
  }

  app.get(`${base}/tasks/:no/history`, withProject("read", async (req, res, id) => {
    const r = await db.query<{ field: string; old_value: string; new_value: string; at: Date; actor: string }>(
      `SELECT h.field, h.old_value, h.new_value, h.at, u.display_name AS actor FROM task_history h JOIN users u ON u.id = h.actor_id WHERE h.project_id = $1 AND h.task_no = $2 ORDER BY h.id DESC`,
      [id, taskNo(req)]);
    res.json(r.rows.map((x) => ({ field: x.field, oldValue: x.old_value, newValue: x.new_value, at: new Date(x.at).toISOString(), actor: x.actor })));
  }));

  const topPosition = (rows: Row[]) => rows.filter((r) => r.parentNo === null).reduce((m, r) => Math.max(m, r.position), 0);

  app.get("/api/schedule-templates", (_req, res) => {
    res.json(Object.entries(SCHEDULE_TEMPLATES).map(([key, t]) => ({ key, label: t.label, tasks: t.tasks.length })));
  });

  app.post(`${base}/schedule/template`, withProject("write", async (req, res, id) => {
    const key = req.body?.key;
    if (typeof key !== "string" || !SCHEDULE_TEMPLATES[key]) return res.status(400).json({ error: "Unknown template" });
    await mutate(req, res, id, "apply-schedule-template", (rows, nextNo) => {
      rows.push(...templateRows(key, nextNo, topPosition(rows))!);
      return key;
    });
  }));

  // Preview (commit=false) validates the file and the combined schedule without saving anything.
  app.post(`${base}/schedule/import`, withProject("write", async (req, res, id) => {
    const csv = req.body?.csv;
    const commit = req.body?.commit === true;
    if (typeof csv !== "string" || csv.length > 2_000_000) return res.status(400).json({ error: "csv text (max 2 MB) is required" });
    const max = await db.query<{ m: number | null }>(`SELECT MAX(task_no) AS m FROM tasks WHERE project_id = $1`, [id]);
    const current = await loadRows(db, id);
    const imp = buildImport(csv, (max.rows[0]?.m ?? 0) + 1, topPosition(current));
    if (imp.errors.length) return res.status(400).json({ error: "Import rejected", issues: imp.errors, warnings: imp.warnings });
    const apply = (rows: Row[]) => { rows.push(...imp.rows); return `${imp.rows.length} tasks`; };
    if (!commit) return mutate(req, res, id, "import-preview", apply, () => ({ commit: false, tasks: imp.rows.length, warnings: imp.warnings }));
    await mutate(req, res, id, "import-schedule", apply);
  }));

  app.get(`${base}/schedule/export.csv`, withProject("read", async (_req, res, id) => {
    const s = await buildSchedule(db, id);
    const head = ["Task ID", "WBS", "Task Name", "Parent ID", "Assigned To", "Start", "Finish", "Duration", "Predecessors", "% Complete", "Status", "Priority", "Milestone", "Baseline Start", "Baseline Finish", "Actual Start", "Actual Finish", "Variance", "Notes"];
    const body = s.tasks.map((t) => [t.no, t.computed?.wbs, t.name, t.parentNo, t.assigned, t.computed?.start, t.computed?.finish, t.computed?.duration, t.predecessors, t.computed?.percent, t.computed?.status, t.priority, t.milestone ? "Yes" : "", t.computed?.baselineStart, t.computed?.baselineFinish, t.actualStart, t.actualFinish, t.computed?.finishVariance, t.notes]);
    res.type("text/csv").setHeader("Content-Disposition", `attachment; filename="${toCode(id)}-schedule.csv"`);
    res.send(toCsv([head, ...body]));
  }));

  app.get(`${base}/calendar`, withProject("read", async (_req, res, id) => res.json(await loadCalendar(db, id))));

  app.put(`${base}/calendar`, withProject("write", async (req, res, id) => {
    const { workdays, holidays } = req.body ?? {};
    if (!Array.isArray(workdays) || !workdays.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) return res.status(400).json({ error: "workdays must be weekday numbers 0 (Sun) to 6 (Sat)" });
    if (!Array.isArray(holidays) || holidays.length > 500 || !holidays.every(isValidDate)) return res.status(400).json({ error: "holidays must be valid dates (YYYY-MM-DD)" });
    const cal: Calendar = { workdays: [...new Set<number>(workdays)].sort(), holidays: [...new Set<string>(holidays)].sort() };
    const bad = validateCalendar(cal);
    if (bad.length) return res.status(400).json({ error: bad[0].message });
    const rows = await loadRows(db, id);
    const project = await getProject(db, id);
    const check = compute(rows.map(toInput), cal, { projectStart: project?.startDate && isValidDate(project.startDate) ? project.startDate : today(), today: today() });
    if (!check.ok) return res.status(400).json({ error: "Calendar rejected", issues: issuesMessage(check.errors) });
    const upd = await db.query(`UPDATE project_calendars SET workdays = $1, updated_at = now() WHERE project_id = $2 RETURNING project_id`, [cal.workdays.join(","), id]);
    if (!upd.rows[0]) await db.query(`INSERT INTO project_calendars (project_id, workdays, updated_at) VALUES ($1,$2,now())`, [id, cal.workdays.join(",")]);
    await db.query(`DELETE FROM calendar_holidays WHERE project_id = $1`, [id]);
    for (const day of cal.holidays) await db.query(`INSERT INTO calendar_holidays (project_id, day) VALUES ($1,$2)`, [id, day]);
    await audit(db, req.user!.id, "update-calendar", "project", toCode(id));
    res.json(await buildSchedule(db, id));
  }));
}

