import type { Application, Request, RequestHandler, Response } from "express";
import type { Db } from "./db.js";
import { isValidDate } from "./engine.js";
import { audit, toCode } from "./projects.js";
import { registerItems } from "./registers.js";
import { toCsv } from "./scheduleTools.js";

type WithProject = (need: "read" | "write", fn: (req: Request, res: Response, id: number) => Promise<unknown>) => RequestHandler;
type Wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => RequestHandler;

export const CLOSURE_KINDS = {
  checklist: { label: "Completion checklist item", prefix: "CL", statuses: ["Open", "Done", "N/A"], open: ["Open"] },
  deliverable: { label: "Final deliverable", prefix: "DL", statuses: ["Outstanding", "Delivered", "Accepted", "Waived"], open: ["Outstanding", "Delivered"] },
  lesson: { label: "Lesson learned", prefix: "LL", statuses: ["Went well", "Needs improvement", "Recommendation"], open: [] as string[] },
} as const;
type Kind = keyof typeof CLOSURE_KINDS;
const kindOf = (k: string): Kind | null => (k in CLOSURE_KINDS ? (k as Kind) : null);

export const CHECKLIST_TEMPLATE = [
  "All planned deliverables are complete or formally waived",
  "Customer acceptance is obtained",
  "Open risks and issues are closed, transferred or accepted",
  "Open action items are closed or reassigned",
  "Outstanding change requests are resolved",
  "Project documents are archived",
  "Lessons learned are recorded",
  "Benefits measures and owners are agreed",
  "Team members are released",
];

export const ACCEPTANCE_STATUSES = ["Not Requested", "Pending", "Accepted", "Accepted with Conditions", "Rejected"];
export const BENEFIT_STATUSES = ["Not Started", "On Track", "At Risk", "Achieved", "Not Achieved"];
const REQUIRED_MONTHS = 3;

const pad = (n: number) => String(n).padStart(3, "0");
const today = () => new Date().toISOString().slice(0, 10);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

interface ItemRow { item_no: number; kind: string; title: string; status: string; owner: string; key_date: string | null; notes: string; detail: string }
const ICOLS = `item_no, kind, title, status, owner, key_date, notes, detail`;
const toItem = (r: ItemRow) => ({
  no: r.item_no, code: `${CLOSURE_KINDS[r.kind as Kind].prefix}-${pad(r.item_no)}`, kind: r.kind, title: r.title, status: r.status,
  owner: r.owner, date: r.key_date, notes: r.notes, detail: r.detail,
});
export type ClosureItem = ReturnType<typeof toItem>;

interface StateRow { acceptance_status: string; accepted_by: string; acceptance_date: string | null; acceptance_notes: string; closure_date: string | null; closed_at: string | null; closer: string | null }

export async function closureState(db: Db, projectId: number) {
  const r = (await db.query<StateRow>(
    `SELECT s.acceptance_status, s.accepted_by, s.acceptance_date, s.acceptance_notes, s.closure_date, s.closed_at, u.display_name AS closer
     FROM closure_state s LEFT JOIN users u ON u.id = s.closed_by WHERE s.project_id = $1`, [projectId])).rows[0];
  return {
    acceptanceStatus: r?.acceptance_status ?? "Not Requested", acceptedBy: r?.accepted_by ?? "", acceptanceDate: r?.acceptance_date ?? null,
    acceptanceNotes: r?.acceptance_notes ?? "", closureDate: r?.closure_date ?? null, closedAt: r?.closed_at ? String(r.closed_at) : null, closedBy: r?.closer ?? null,
  };
}

export async function closureItems(db: Db, projectId: number, kind: Kind) {
  const rows = (await db.query<ItemRow>(`SELECT ${ICOLS} FROM closure_items WHERE project_id = $1 AND kind = $2 ORDER BY item_no`, [projectId, kind])).rows;
  return rows.map(toItem);
}

interface BenefitRow { id: number; benefit_no: number; kpi: string; unit: string; baseline: number | null; target: number | null; owner: string; status: string; comments: string }
interface MeasRow { benefit_id: number; measured_on: string; actual: number; comments: string }

export async function benefitsData(db: Db, projectId: number) {
  const bens = (await db.query<BenefitRow>(`SELECT id, benefit_no, kpi, unit, baseline, target, owner, status, comments FROM benefits WHERE project_id = $1 ORDER BY benefit_no`, [projectId])).rows;
  const meas = (await db.query<MeasRow>(
    `SELECT m.benefit_id, m.measured_on, m.actual, m.comments FROM benefit_measurements m JOIN benefits b ON b.id = m.benefit_id WHERE b.project_id = $1 ORDER BY m.measured_on`, [projectId])).rows;
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return bens.map((b) => {
    const ms = meas.filter((m) => m.benefit_id === b.id).map((m) => ({ measuredOn: m.measured_on, actual: Number(m.actual), comments: m.comments }));
    const months = new Set(ms.map((m) => m.measuredOn.slice(0, 7))).size;
    const latest = ms.at(-1) ?? null;
    return {
      no: b.benefit_no, code: `B-${pad(b.benefit_no)}`, kpi: b.kpi, unit: b.unit, baseline: num(b.baseline), target: num(b.target), owner: b.owner, status: b.status, comments: b.comments,
      measurements: ms, latest, monthsMeasured: months, requiredMonths: REQUIRED_MONTHS, monitoringComplete: months >= REQUIRED_MONTHS,
    };
  });
}
export type Benefit = Awaited<ReturnType<typeof benefitsData>>[number];

export async function readiness(db: Db, projectId: number) {
  const state = await closureState(db, projectId);
  const checklist = await closureItems(db, projectId, "checklist");
  const deliverables = await closureItems(db, projectId, "deliverable");
  const openChecklist = checklist.filter((i) => i.status === "Open");
  const outstanding = deliverables.filter((i) => CLOSURE_KINDS.deliverable.open.includes(i.status as never));
  const blockers: string[] = [];
  if (!checklist.length) blockers.push("The completion checklist is empty; add the template or your own items.");
  if (openChecklist.length) blockers.push(`${openChecklist.length} checklist item(s) are still open.`);
  if (outstanding.length) blockers.push(`${outstanding.length} deliverable(s) are not yet accepted or waived.`);
  if (!["Accepted", "Accepted with Conditions"].includes(state.acceptanceStatus)) blockers.push(`Customer acceptance is "${state.acceptanceStatus}".`);
  const risks = (await registerItems(db, projectId, "risk")).filter((r) => !["Occurred", "Closed"].includes(r.status));
  const issues = (await registerItems(db, projectId, "issue")).filter((i) => !["Resolved", "Closed"].includes(i.status));
  const warnings: string[] = [];
  if (risks.length) warnings.push(`${risks.length} risk(s) are still open.`);
  if (issues.length) warnings.push(`${issues.length} issue(s) are still open.`);
  return { ready: blockers.length === 0, blockers, warnings, openRisks: risks.map((r) => ({ code: r.code, title: r.title, severity: r.severity })), openIssues: issues.map((i) => ({ code: i.code, title: i.title, priority: i.priority })) };
}

export function registerClosure(app: Application, db: Db, withProject: WithProject, _wrap: Wrap) {
  const base = "/api/projects/:id/closure";
  const isClosed = async (id: number) => (await closureState(db, id)).closedAt !== null;
  const locked = (res: Response) => res.status(409).json({ error: "The project is closed. Reopen closure to change these records." });

  const ensureState = async (id: number) => {
    const r = await db.query(`SELECT 1 FROM closure_state WHERE project_id = $1`, [id]);
    if (!r.rows.length) await db.query(`INSERT INTO closure_state (project_id) VALUES ($1)`, [id]);
  };

  app.get(base, withProject("read", async (_req, res, id) => {
    res.json({
      state: await closureState(db, id), readiness: await readiness(db, id), template: CHECKLIST_TEMPLATE, acceptanceStatuses: ACCEPTANCE_STATUSES,
      kinds: Object.fromEntries(Object.entries(CLOSURE_KINDS).map(([k, v]) => [k, { label: v.label, statuses: v.statuses }])),
      checklist: await closureItems(db, id, "checklist"), deliverables: await closureItems(db, id, "deliverable"), lessons: await closureItems(db, id, "lesson"),
    });
  }));

  const parseItem = (kind: Kind, b: Record<string, unknown>, partial: boolean) => {
    const out: { title?: string; status?: string; owner?: string; date?: string | null; notes?: string; detail?: string } = {};
    if (!partial || b.title !== undefined) {
      const t = text(b.title, 300);
      if (!t) return { error: "title is required" } as const;
      out.title = t;
    }
    if (b.status !== undefined) {
      if (typeof b.status !== "string" || !(CLOSURE_KINDS[kind].statuses as readonly string[]).includes(b.status)) return { error: `status must be one of ${CLOSURE_KINDS[kind].statuses.join(", ")}` } as const;
      out.status = b.status;
    }
    if (b.owner !== undefined) out.owner = text(b.owner, 200);
    if (b.notes !== undefined) out.notes = text(b.notes, 5000);
    if (b.detail !== undefined) out.detail = text(b.detail, 5000);
    if (b.date !== undefined) {
      if (b.date !== null && b.date !== "" && !isValidDate(b.date)) return { error: "date must be YYYY-MM-DD" } as const;
      out.date = b.date ? String(b.date) : null;
    }
    return { value: out } as const;
  };

  app.post(`${base}/items`, withProject("write", async (req, res, id) => {
    const kind = kindOf(String(req.body?.kind));
    if (!kind) return res.status(400).json({ error: "kind must be checklist, deliverable or lesson" });
    if (await isClosed(id)) return locked(res);
    const p = parseItem(kind, req.body ?? {}, false);
    if ("error" in p) return res.status(400).json({ error: p.error });
    const v = p.value;
    const max = await db.query<{ m: number | null }>(`SELECT MAX(item_no) AS m FROM closure_items WHERE project_id = $1 AND kind = $2`, [id, kind]);
    const ins = await db.query<ItemRow>(
      `INSERT INTO closure_items (project_id, kind, item_no, title, status, owner, key_date, notes, detail, created_by, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now()) RETURNING ${ICOLS}`,
      [id, kind, (max.rows[0]?.m ?? 0) + 1, v.title, v.status ?? CLOSURE_KINDS[kind].statuses[0], v.owner ?? "", v.date ?? null, v.notes ?? "", v.detail ?? "", req.user!.id],
    );
    const item = toItem(ins.rows[0]);
    await audit(db, req.user!.id, `create-closure-${kind}`, "project", toCode(id), item.code);
    res.status(201).json(item);
  }));

  app.post(`${base}/checklist/template`, withProject("write", async (req, res, id) => {
    if (await isClosed(id)) return locked(res);
    const have = new Set((await closureItems(db, id, "checklist")).map((i) => i.title));
    let n = (await db.query<{ m: number | null }>(`SELECT MAX(item_no) AS m FROM closure_items WHERE project_id = $1 AND kind = 'checklist'`, [id])).rows[0]?.m ?? 0;
    let added = 0;
    for (const title of CHECKLIST_TEMPLATE.filter((t) => !have.has(t))) {
      n += 1; added += 1;
      await db.query(`INSERT INTO closure_items (project_id, kind, item_no, title, status, created_by, updated_at) VALUES ($1,'checklist',$2,$3,'Open',$4,now())`, [id, n, title, req.user!.id]);
    }
    await audit(db, req.user!.id, "apply-closure-template", "project", toCode(id), `${added} added`);
    res.json({ added, checklist: await closureItems(db, id, "checklist") });
  }));

  const loadItem = async (id: number, kind: Kind, no: number) =>
    (await db.query<ItemRow>(`SELECT ${ICOLS} FROM closure_items WHERE project_id = $1 AND kind = $2 AND item_no = $3`, [id, kind, no])).rows[0];

  app.patch(`${base}/items/:kind/:no`, withProject("write", async (req, res, id) => {
    const kind = kindOf(String(req.params.kind));
    const no = Number(req.params.no);
    if (!kind || !Number.isInteger(no)) return res.status(404).json({ error: "Not found" });
    if (await isClosed(id)) return locked(res);
    const before = await loadItem(id, kind, no);
    if (!before) return res.status(404).json({ error: "Not found" });
    const p = parseItem(kind, req.body ?? {}, true);
    if ("error" in p) return res.status(400).json({ error: p.error });
    const v = p.value;
    const m = { title: v.title ?? before.title, status: v.status ?? before.status, owner: v.owner ?? before.owner, date: v.date === undefined ? before.key_date : v.date, notes: v.notes ?? before.notes, detail: v.detail ?? before.detail };
    await db.query(
      `UPDATE closure_items SET title=$1, status=$2, owner=$3, key_date=$4, notes=$5, detail=$6, updated_at=now() WHERE project_id=$7 AND kind=$8 AND item_no=$9`,
      [m.title, m.status, m.owner, m.date, m.notes, m.detail, id, kind, no],
    );
    await audit(db, req.user!.id, `update-closure-${kind}`, "project", toCode(id), toItem(before).code);
    res.json(toItem((await loadItem(id, kind, no))!));
  }));

  app.delete(`${base}/items/:kind/:no`, withProject("write", async (req, res, id) => {
    const kind = kindOf(String(req.params.kind));
    const no = Number(req.params.no);
    if (!kind || !Number.isInteger(no)) return res.status(404).json({ error: "Not found" });
    if (await isClosed(id)) return locked(res);
    const before = await loadItem(id, kind, no);
    if (!before) return res.status(404).json({ error: "Not found" });
    await db.query(`DELETE FROM closure_items WHERE project_id = $1 AND kind = $2 AND item_no = $3`, [id, kind, no]);
    await audit(db, req.user!.id, `delete-closure-${kind}`, "project", toCode(id), toItem(before).code);
    res.status(204).end();
  }));

  app.put(`${base}/acceptance`, withProject("write", async (req, res, id) => {
    if (await isClosed(id)) return locked(res);
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (typeof b.status !== "string" || !ACCEPTANCE_STATUSES.includes(b.status)) return res.status(400).json({ error: `status must be one of ${ACCEPTANCE_STATUSES.join(", ")}` });
    const by = text(b.acceptedBy, 200);
    const date = b.date === undefined || b.date === null || b.date === "" ? null : b.date;
    if (date !== null && !isValidDate(date)) return res.status(400).json({ error: "date must be YYYY-MM-DD" });
    if (["Accepted", "Accepted with Conditions", "Rejected"].includes(b.status) && (!by || !date)) return res.status(400).json({ error: "Who responded and the date are required to record a decision" });
    await ensureState(id);
    await db.query(`UPDATE closure_state SET acceptance_status=$1, accepted_by=$2, acceptance_date=$3, acceptance_notes=$4 WHERE project_id=$5`, [b.status, by, date, text(b.notes, 5000), id]);
    await audit(db, req.user!.id, "closure-acceptance", "project", toCode(id), b.status);
    res.json(await closureState(db, id));
  }));

  app.post(`${base}/approve`, withProject("write", async (req, res, id) => {
    if (await isClosed(id)) return locked(res);
    if (req.body?.confirm !== true) return res.status(400).json({ error: "confirm: true is required to approve closure" });
    const date = req.body?.closureDate ?? today();
    if (!isValidDate(date)) return res.status(400).json({ error: "closureDate must be YYYY-MM-DD" });
    const r = await readiness(db, id);
    if (!r.ready) return res.status(409).json({ error: "Closure is blocked", blockers: r.blockers });
    await ensureState(id);
    await db.query(`UPDATE closure_state SET closure_date=$1, closed_by=$2, closed_at=now() WHERE project_id=$3`, [date, req.user!.id, id]);
    await db.query(`UPDATE projects SET status = 'Closed', updated_at = now() WHERE id = $1`, [id]);
    await audit(db, req.user!.id, "approve-closure", "project", toCode(id), date);
    res.json({ state: await closureState(db, id), readiness: await readiness(db, id) });
  }));

  app.post(`${base}/reopen`, withProject("write", async (req, res, id) => {
    if (!(await isClosed(id))) return res.status(409).json({ error: "The project is not closed" });
    await db.query(`UPDATE closure_state SET closure_date=NULL, closed_by=NULL, closed_at=NULL WHERE project_id=$1`, [id]);
    await db.query(`UPDATE projects SET status = 'Closure', updated_at = now() WHERE id = $1`, [id]);
    await audit(db, req.user!.id, "reopen-closure", "project", toCode(id));
    res.json({ state: await closureState(db, id) });
  }));

  // Benefits stay editable after closure: they are measured for months afterwards.
  const parseBenefit = (b: Record<string, unknown>, partial: boolean) => {
    const out: { kpi?: string; unit?: string; baseline?: number | null; target?: number | null; owner?: string; status?: string; comments?: string } = {};
    if (!partial || b.kpi !== undefined) {
      const k = text(b.kpi, 300);
      if (!k) return { error: "kpi is required" } as const;
      out.kpi = k;
    }
    for (const f of ["baseline", "target"] as const) {
      if (b[f] === undefined) continue;
      if (b[f] === null || b[f] === "") out[f] = null;
      else if (typeof b[f] === "number" && Number.isFinite(b[f])) out[f] = b[f] as number;
      else return { error: `${f} must be a number` } as const;
    }
    if (b.unit !== undefined) out.unit = text(b.unit, 50);
    if (b.owner !== undefined) out.owner = text(b.owner, 200);
    if (b.comments !== undefined) out.comments = text(b.comments, 5000);
    if (b.status !== undefined) {
      if (typeof b.status !== "string" || !BENEFIT_STATUSES.includes(b.status)) return { error: `status must be one of ${BENEFIT_STATUSES.join(", ")}` } as const;
      out.status = b.status;
    }
    return { value: out } as const;
  };

  app.get(`${base}/benefits`, withProject("read", async (_req, res, id) => res.json({ statuses: BENEFIT_STATUSES, requiredMonths: REQUIRED_MONTHS, benefits: await benefitsData(db, id) })));

  app.post(`${base}/benefits`, withProject("write", async (req, res, id) => {
    const p = parseBenefit(req.body ?? {}, false);
    if ("error" in p) return res.status(400).json({ error: p.error });
    const v = p.value;
    const max = await db.query<{ m: number | null }>(`SELECT MAX(benefit_no) AS m FROM benefits WHERE project_id = $1`, [id]);
    const no = (max.rows[0]?.m ?? 0) + 1;
    await db.query(
      `INSERT INTO benefits (project_id, benefit_no, kpi, unit, baseline, target, owner, status, comments, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [id, no, v.kpi, v.unit ?? "", v.baseline ?? null, v.target ?? null, v.owner ?? "", v.status ?? "Not Started", v.comments ?? "", req.user!.id],
    );
    await audit(db, req.user!.id, "create-benefit", "project", toCode(id), `B-${pad(no)}`);
    res.status(201).json((await benefitsData(db, id)).find((b) => b.no === no));
  }));

  app.patch(`${base}/benefits/:no`, withProject("write", async (req, res, id) => {
    const no = Number(req.params.no);
    const cur = (await benefitsData(db, id)).find((b) => b.no === no);
    if (!cur) return res.status(404).json({ error: "Not found" });
    const p = parseBenefit(req.body ?? {}, true);
    if ("error" in p) return res.status(400).json({ error: p.error });
    const v = { ...cur, ...p.value };
    await db.query(`UPDATE benefits SET kpi=$1, unit=$2, baseline=$3, target=$4, owner=$5, status=$6, comments=$7 WHERE project_id=$8 AND benefit_no=$9`,
      [v.kpi, v.unit, v.baseline, v.target, v.owner, v.status, v.comments, id, no]);
    await audit(db, req.user!.id, "update-benefit", "project", toCode(id), cur.code);
    res.json((await benefitsData(db, id)).find((b) => b.no === no));
  }));

  app.post(`${base}/benefits/:no/measurements`, withProject("write", async (req, res, id) => {
    const no = Number(req.params.no);
    const row = (await db.query<{ id: number }>(`SELECT id FROM benefits WHERE project_id = $1 AND benefit_no = $2`, [id, no])).rows[0];
    if (!row) return res.status(404).json({ error: "Not found" });
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (!isValidDate(b.measuredOn)) return res.status(400).json({ error: "measuredOn must be YYYY-MM-DD" });
    if (b.measuredOn > today()) return res.status(400).json({ error: "measuredOn cannot be in the future" });
    if (typeof b.actual !== "number" || !Number.isFinite(b.actual)) return res.status(400).json({ error: "actual must be a number" });
    const dup = await db.query(`SELECT 1 FROM benefit_measurements WHERE benefit_id = $1 AND measured_on = $2`, [row.id, b.measuredOn]);
    if (dup.rows.length) return res.status(409).json({ error: "A measurement already exists for that date" });
    await db.query(`INSERT INTO benefit_measurements (benefit_id, measured_on, actual, comments, recorded_by) VALUES ($1,$2,$3,$4,$5)`, [row.id, b.measuredOn, b.actual, text(b.comments, 2000), req.user!.id]);
    await audit(db, req.user!.id, "measure-benefit", "project", toCode(id), `B-${pad(no)} ${b.measuredOn}`);
    res.status(201).json((await benefitsData(db, id)).find((x) => x.no === no));
  }));

  app.get(`${base}/export.csv`, withProject("read", async (_req, res, id) => {
    const rows: unknown[][] = [["Section", "ID", "Title / KPI", "Status", "Owner", "Date", "Notes"]];
    for (const k of ["checklist", "deliverable", "lesson"] as Kind[]) for (const i of await closureItems(db, id, k)) rows.push([k, i.code, i.title, i.status, i.owner, i.date ?? "", [i.notes, i.detail].filter(Boolean).join(" | ")]);
    const st = await closureState(db, id);
    rows.push(["acceptance", "", st.acceptanceStatus, "", st.acceptedBy, st.acceptanceDate ?? "", st.acceptanceNotes]);
    rows.push([], ["Benefit", "KPI", "Unit", "Baseline", "Target", "Measured on", "Actual", "Status", "Owner"]);
    for (const b of await benefitsData(db, id)) {
      if (!b.measurements.length) rows.push([b.code, b.kpi, b.unit, b.baseline ?? "", b.target ?? "", "", "", b.status, b.owner]);
      for (const m of b.measurements) rows.push([b.code, b.kpi, b.unit, b.baseline ?? "", b.target ?? "", m.measuredOn, m.actual, b.status, b.owner]);
    }
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="closure-${toCode(id)}.csv"`);
    res.send(toCsv(rows));
  }));
}
