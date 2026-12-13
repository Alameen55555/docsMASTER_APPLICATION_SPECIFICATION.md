import type { Application, Request, RequestHandler, Response } from "express";
import sanitizeHtml from "sanitize-html";
import type { Db } from "./db.js";
import { audit, toCode } from "./projects.js";
import { sanitizeRich } from "./sanitize.js";
import { isValidDate } from "./engine.js";
import { buildSchedule } from "./schedule.js";
import { toCsv } from "./scheduleTools.js";

type WithProject = (need: "read" | "write", fn: (req: Request, res: Response, id: number) => Promise<unknown>) => RequestHandler;
type Wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => RequestHandler;

export type FieldDef = { key: string; label: string; type: "text" | "rich" | "date" | "int" | "enum"; max?: number; min?: number; required?: boolean; default?: string | number; options?: string[] };
export type KindDef = {
  key: string; label: string; plural: string; prefix: string;
  statuses: string[]; closed: string[];
  priorityLabel: string | null; priorities: string[];
  descriptionLabel: string;
  dateLabel: string | null; dateRequired?: boolean; trackOverdue?: boolean;
  fields: FieldDef[];
};

const SEVERITIES = ["Low", "Medium", "High", "Critical"];
const ECD = "Estimated completion date (ECD)";

export const KINDS: KindDef[] = [
  {
    key: "risk", label: "Risk", plural: "Risks", prefix: "R", statuses: ["Open", "Mitigating", "Accepted", "Occurred", "Closed"], closed: ["Occurred", "Closed"],
    priorityLabel: null, priorities: [], descriptionLabel: "Description", dateLabel: ECD, trackOverdue: true,
    fields: [
      { key: "probability", label: "Probability (1-5)", type: "int", min: 1, max: 5, required: true, default: 3 },
      { key: "impact", label: "Impact (1-5)", type: "int", min: 1, max: 5, required: true, default: 3 },
      { key: "response", label: "Response", type: "rich" },
    ],
  },
  {
    key: "issue", label: "Issue", plural: "Issues", prefix: "I", statuses: ["Open", "In Progress", "Resolved", "Closed"], closed: ["Resolved", "Closed"],
    priorityLabel: "Severity", priorities: SEVERITIES, descriptionLabel: "Description", dateLabel: ECD, trackOverdue: true,
    fields: [{ key: "response", label: "Resolution response", type: "rich" }],
  },
  {
    key: "action", label: "Action item", plural: "Action Items", prefix: "A", statuses: ["Open", "In Progress", "Completed", "Cancelled"], closed: ["Completed", "Cancelled"],
    priorityLabel: "Priority", priorities: SEVERITIES, descriptionLabel: "Description", dateLabel: "Due date", trackOverdue: true,
    fields: [{ key: "completionDate", label: "Completion date", type: "date" }],
  },
  {
    key: "decision", label: "Decision", plural: "Decisions", prefix: "D", statuses: ["Proposed", "Approved", "Rejected", "Deferred"], closed: ["Approved", "Rejected"],
    priorityLabel: null, priorities: [], descriptionLabel: "Description", dateLabel: "Decision date",
    fields: [
      { key: "approvalAuthority", label: "Approval authority", type: "text", max: 200 },
      { key: "impact", label: "Impact", type: "rich" },
      { key: "supportingDocuments", label: "Supporting documents (references)", type: "text", max: 1000 },
    ],
  },
  {
    key: "change_request", label: "Change request", plural: "Change Requests", prefix: "CR", statuses: ["Submitted", "Under Review", "Approved", "Rejected", "Withdrawn", "Implemented"], closed: ["Rejected", "Withdrawn", "Implemented"],
    priorityLabel: null, priorities: [], descriptionLabel: "Description", dateLabel: "Decision date",
    fields: [
      { key: "requestor", label: "Requestor", type: "text", max: 200 },
      { key: "submittedDate", label: "Submitted date", type: "date" },
      { key: "impact", label: "Impact", type: "rich" },
      { key: "costImpact", label: "Cost impact (free text)", type: "text", max: 200 },
      { key: "scheduleImpactDays", label: "Schedule impact (working days)", type: "int", min: -3650, max: 3650 },
    ],
  },
  {
    key: "meeting_note", label: "Meeting note", plural: "Meeting Notes", prefix: "M", statuses: ["Draft", "Final"], closed: [],
    priorityLabel: null, priorities: [], descriptionLabel: "Discussion", dateLabel: "Meeting date", dateRequired: true,
    fields: [
      { key: "participants", label: "Participants", type: "text", max: 2000 },
      { key: "agenda", label: "Agenda", type: "rich" },
    ],
  },
];

const byKey = new Map(KINDS.map((k) => [k.key, k]));
export const kindDef = (k: string) => byKey.get(k);

const today = () => new Date().toISOString().slice(0, 10);
const plain = (html: string) => sanitizeHtml(html, { allowedTags: [], allowedAttributes: {} }).replace(/\s+/g, " ").trim();
const pad = (n: number) => String(n).padStart(3, "0");

export const severityOf = (probability: number, impact: number) => {
  const score = probability * impact;
  return { score, label: score >= 15 ? "Critical" : score >= 10 ? "High" : score >= 5 ? "Medium" : "Low" };
};

type DbRow = {
  id: number; item_no: number; kind: string; title: string; description: string; owner: string; status: string; priority: string | null; key_date: string | null;
  fields: string; created_at: Date; updated_at: Date; archived_at: Date | null;
};
type Fields = Record<string, string | number | null>;

const COLS = `id, item_no, kind, title, description, owner, status, priority, key_date, fields, created_at, updated_at, archived_at`;

function toItem(def: KindDef, r: DbRow) {
  const fields = JSON.parse(r.fields) as Fields;
  const closed = def.closed.includes(r.status);
  const sev = def.key === "risk" && typeof fields.probability === "number" && typeof fields.impact === "number" ? severityOf(fields.probability, fields.impact) : null;
  return {
    no: r.item_no, code: `${def.prefix}-${pad(r.item_no)}`, kind: def.key,
    title: r.title, description: r.description, owner: r.owner, status: r.status, priority: r.priority, date: r.key_date, fields,
    severity: sev?.label ?? null, severityScore: sev?.score ?? null,
    overdue: !!def.trackOverdue && !r.archived_at && !closed && !!r.key_date && r.key_date < today(),
    archived: !!r.archived_at,
    createdAt: new Date(r.created_at).toISOString(), updatedAt: new Date(r.updated_at).toISOString(),
  };
}
type Item = ReturnType<typeof toItem>;

type Parsed = { error: string } | { common: Partial<Pick<Item, "title" | "description" | "owner" | "status" | "priority" | "date">>; fields: Fields };

function parse(def: KindDef, b: Record<string, unknown>): Parsed {
  const common: Partial<Pick<Item, "title" | "description" | "owner" | "status" | "priority" | "date">> = {};
  const fields: Fields = {};
  if (b.title !== undefined) {
    if (typeof b.title !== "string" || !b.title.trim() || b.title.length > 200) return { error: "title must be 1-200 characters" };
    common.title = b.title.trim();
  }
  if (b.description !== undefined) {
    if (typeof b.description !== "string" || b.description.length > 100000) return { error: "description is invalid or too long" };
    common.description = sanitizeRich(b.description);
  }
  if (b.owner !== undefined) {
    if (typeof b.owner !== "string" || b.owner.length > 200) return { error: "owner must be at most 200 characters" };
    common.owner = b.owner.trim();
  }
  if (b.status !== undefined) {
    if (typeof b.status !== "string" || !def.statuses.includes(b.status)) return { error: `status must be one of ${def.statuses.join(", ")}` };
    common.status = b.status;
  }
  if (b.priority !== undefined) {
    if (!def.priorityLabel) { if (b.priority !== null && b.priority !== "") return { error: `${def.label} has no priority` }; }
    else if (typeof b.priority !== "string" || !def.priorities.includes(b.priority)) return { error: `${def.priorityLabel} must be one of ${def.priorities.join(", ")}` };
    else common.priority = b.priority;
  }
  if (b.date !== undefined) {
    if (b.date === null || b.date === "") {
      if (def.dateRequired) return { error: `${def.dateLabel} is required` };
      common.date = null;
    } else if (!def.dateLabel || !isValidDate(b.date)) return { error: `${def.dateLabel ?? "date"} must be a valid date (YYYY-MM-DD)` };
    else common.date = b.date;
  }
  const given = b.fields;
  if (given !== undefined) {
    if (typeof given !== "object" || given === null || Array.isArray(given)) return { error: "fields must be an object" };
    const g = given as Record<string, unknown>;
    for (const f of def.fields) {
      const v = g[f.key];
      if (v === undefined) continue;
      const empty = v === null || v === "";
      if (empty) {
        if (f.required) return { error: `${f.label} is required` };
        fields[f.key] = f.type === "int" || f.type === "date" ? null : "";
        continue;
      }
      if (f.type === "int") {
        if (typeof v !== "number" || !Number.isInteger(v) || v < (f.min ?? -1e9) || v > (f.max ?? 1e9)) return { error: `${f.label} must be a whole number${f.min !== undefined ? ` from ${f.min} to ${f.max}` : ""}` };
        fields[f.key] = v;
      } else if (f.type === "date") {
        if (!isValidDate(v)) return { error: `${f.label} must be a valid date (YYYY-MM-DD)` };
        fields[f.key] = v;
      } else if (f.type === "rich") {
        if (typeof v !== "string" || v.length > 100000) return { error: `${f.label} is invalid or too long` };
        fields[f.key] = sanitizeRich(v);
      } else {
        if (typeof v !== "string" || v.length > (f.max ?? 500)) return { error: `${f.label} must be at most ${f.max ?? 500} characters` };
        fields[f.key] = v.trim();
      }
    }
  }
  return { common, fields };
}

const csvHead = (def: KindDef) => ["Number", "Title", def.descriptionLabel, "Owner", "Status", ...(def.priorityLabel ? [def.priorityLabel] : []), ...(def.dateLabel ? [def.dateLabel] : []), ...def.fields.map((f) => f.label), ...(def.key === "risk" ? ["Severity"] : []), "Overdue", "Archived"];
const csvRow = (def: KindDef, i: Item) => [
  i.code, i.title, plain(i.description), i.owner, i.status, ...(def.priorityLabel ? [i.priority] : []), ...(def.dateLabel ? [i.date] : []),
  ...def.fields.map((f) => (f.type === "rich" ? plain(String(i.fields[f.key] ?? "")) : i.fields[f.key] ?? "")),
  ...(def.key === "risk" ? [i.severity] : []), i.overdue ? "Yes" : "", i.archived ? "Yes" : "",
];

const SORTS: Record<string, (i: Item) => string | number> = {
  no: (i) => i.no, title: (i) => i.title.toLowerCase(), owner: (i) => i.owner.toLowerCase(), status: (i) => i.status,
  priority: (i) => SEVERITIES.indexOf(i.priority ?? ""), date: (i) => i.date ?? "9999-99-99", severity: (i) => i.severityScore ?? 0,
};

// Milestones are schedule tasks flagged as milestones: one record, two views.
export async function milestonesFor(db: Db, projectId: number) {
  const s = await buildSchedule(db, projectId);
  return s.tasks.filter((t) => t.milestone && t.computed).map((t) => ({
    id: `M-${pad(t.no)}`, taskNo: t.no, name: t.name, description: t.notes, owner: t.assigned,
    baseline: t.computed!.baselineFinish, forecast: t.computed!.finish, actual: t.actualFinish ?? (t.percent === 100 ? t.computed!.finish : null),
    status: t.computed!.status, overdue: t.computed!.overdue, variance: t.computed!.finishVariance, percent: t.computed!.percent,
  }));
}

// Non-archived items of one kind, for modules that read the shared registers (Reporting).
export async function registerItems(db: Db, projectId: number, kind: string) {
  const def = kindDef(kind);
  if (!def) return [];
  const rows = (await db.query<DbRow>(`SELECT ${COLS} FROM register_items WHERE project_id = $1 AND kind = $2 ORDER BY item_no`, [projectId, kind])).rows;
  return rows.map((r) => toItem(def, r)).filter((i) => !i.archived);
}

export function registerRegisters(app: Application, db: Db, withProject: WithProject, wrap: Wrap) {
  const base = "/api/projects/:id/registers";

  const loadRows = async (projectId: number, kind: string) =>
    (await db.query<DbRow>(`SELECT ${COLS} FROM register_items WHERE project_id = $1 AND kind = $2 ORDER BY item_no`, [projectId, kind])).rows;
  const loadOne = async (projectId: number, kind: string, no: number) =>
    (await db.query<DbRow>(`SELECT ${COLS} FROM register_items WHERE project_id = $1 AND kind = $2 AND item_no = $3`, [projectId, kind, no])).rows[0];

  const defaultFields = (def: KindDef): Fields => Object.fromEntries(def.fields.filter((f) => f.default !== undefined).map((f) => [f.key, f.default as number | string]));

  async function create(db2: Db, userId: number, projectId: number, def: KindDef, input: Record<string, unknown>, extra: Fields = {}): Promise<{ error: string } | { item: Item }> {
    const p = parse(def, input);
    if ("error" in p) return p;
    const c = p.common;
    if (!c.title) return { error: "title is required" };
    if (def.dateRequired && !c.date) return { error: `${def.dateLabel} is required` };
    const fields: Fields = { ...defaultFields(def), ...p.fields, ...extra };
    for (const f of def.fields) if (f.required && (fields[f.key] === undefined || fields[f.key] === null)) return { error: `${f.label} is required` };
    const status = c.status ?? def.statuses[0];
    if (def.key === "action" && status === "Completed" && !fields.completionDate) fields.completionDate = today();
    const priority = def.priorityLabel ? c.priority ?? "Medium" : null;
    const max = await db2.query<{ m: number | null }>(`SELECT MAX(item_no) AS m FROM register_items WHERE project_id = $1 AND kind = $2`, [projectId, def.key]);
    const ins = await db2.query<DbRow>(
      `INSERT INTO register_items (project_id, kind, item_no, title, description, owner, status, priority, key_date, fields, created_by, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now(),now()) RETURNING ${COLS}`,
      [projectId, def.key, (max.rows[0]?.m ?? 0) + 1, c.title, c.description ?? "", c.owner ?? "", status, priority, c.date ?? null, JSON.stringify(fields), userId],
    );
    const item = toItem(def, ins.rows[0]);
    await audit(db2, userId, `create-${def.key}`, "project", toCode(projectId), item.code);
    return { item };
  }

  const filtered = async (projectId: number, def: KindDef, q: Request["query"]) => {
    const text = typeof q.q === "string" ? q.q.trim().toLowerCase() : "";
    const status = typeof q.status === "string" ? q.status : "";
    const owner = typeof q.owner === "string" ? q.owner.trim().toLowerCase() : "";
    const archived = q.archived === "1" || q.archived === "true";
    let items = (await loadRows(projectId, def.key)).map((r) => toItem(def, r)).filter((i) => i.archived === archived);
    if (text) items = items.filter((i) => `${i.code} ${i.title} ${i.owner} ${plain(i.description)}`.toLowerCase().includes(text));
    if (status) items = items.filter((i) => i.status === status);
    if (owner) items = items.filter((i) => i.owner.toLowerCase().includes(owner));
    if (q.overdue === "1") items = items.filter((i) => i.overdue);
    const sort = typeof q.sort === "string" && SORTS[q.sort] ? SORTS[q.sort] : SORTS.no;
    const dir = q.dir === "desc" ? -1 : 1;
    return items.sort((a, b) => (sort(a) < sort(b) ? -dir : sort(a) > sort(b) ? dir : a.no - b.no));
  };

  app.get("/api/register-kinds", wrap(async (_req, res) => res.json(KINDS)));

  const milestones = (projectId: number) => milestonesFor(db, projectId);

  app.get(`${base}/milestones`, withProject("read", async (_req, res, id) => res.json({ items: await milestones(id) })));

  app.get(`${base}/overview`, withProject("read", async (_req, res, id) => {
    const out: Record<string, unknown> = {};
    for (const def of KINDS) {
      const items = (await loadRows(id, def.key)).map((r) => toItem(def, r)).filter((i) => !i.archived);
      const open = items.filter((i) => !def.closed.includes(i.status));
      out[def.key] = {
        label: def.plural, total: items.length, open: open.length, overdue: items.filter((i) => i.overdue).length,
        ...(def.key === "risk" ? { highOrCritical: open.filter((i) => i.severity === "High" || i.severity === "Critical").length } : {}),
        ...(def.key === "issue" ? { critical: open.filter((i) => i.priority === "Critical").length } : {}),
      };
    }
    const ms = await milestones(id);
    out.milestone = { label: "Milestones", total: ms.length, completed: ms.filter((m) => m.status === "Completed").length, overdue: ms.filter((m) => m.overdue).length, upcoming: ms.filter((m) => m.status !== "Completed" && !m.overdue).length };
    res.json(out);
  }));

  const defOr404 = (req: Request, res: Response) => {
    const def = kindDef(String(req.params.kind));
    if (!def) res.status(404).json({ error: "Unknown register" });
    return def;
  };
  const noOr400 = (req: Request, res: Response) => {
    const n = Number(req.params.no);
    if (!Number.isInteger(n) || n < 1) res.status(400).json({ error: "invalid item number" });
    return Number.isInteger(n) && n >= 1 ? n : null;
  };

  app.get(`${base}/:kind`, withProject("read", async (req, res, id) => {
    const def = defOr404(req, res);
    if (!def) return;
    const all = await filtered(id, def, req.query);
    const limit = Math.min(Math.max(Number(req.query.limit) || 200, 1), 500);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const page = all.slice(offset, offset + limit);
    const cm = (await db.query<{ item_no: number; body: string }>(
      `SELECT i.item_no, c.body FROM register_comments c JOIN register_items i ON i.id = c.item_id WHERE i.project_id = $1 AND i.kind = $2 ORDER BY c.id`, [id, def.key])).rows;
    const latest = new Map<number, { body: string; count: number }>();
    for (const c of cm) latest.set(c.item_no, { body: c.body, count: (latest.get(c.item_no)?.count ?? 0) + 1 });
    res.json({ total: all.length, items: page.map((i) => ({ ...i, latestComment: latest.get(i.no)?.body ?? "", commentCount: latest.get(i.no)?.count ?? 0 })) });
  }));

  app.get(`${base}/:kind/export.csv`, withProject("read", async (req, res, id) => {
    const def = defOr404(req, res);
    if (!def) return;
    const items = await filtered(id, def, req.query);
    res.type("text/csv").setHeader("Content-Disposition", `attachment; filename="${toCode(id)}-${def.key}.csv"`);
    res.send(toCsv([csvHead(def), ...items.map((i) => csvRow(def, i))]));
  }));

  app.post(`${base}/:kind`, withProject("write", async (req, res, id) => {
    const def = defOr404(req, res);
    if (!def) return;
    const r = await create(db, req.user!.id, id, def, req.body ?? {});
    if ("error" in r) return res.status(400).json({ error: r.error });
    res.status(201).json(r.item);
  }));

  const linkedItems = async (id: number, no: number) => {
    const out: { kind: string; code: string; title: string; status: string }[] = [];
    for (const k of ["action", "decision"]) {
      const def = kindDef(k)!;
      for (const r of await loadRows(id, k)) {
        const i = toItem(def, r);
        if (!i.archived && i.fields.sourceNote === no) out.push({ kind: k, code: i.code, title: i.title, status: i.status });
      }
    }
    return out;
  };

  app.get(`${base}/:kind/:no`, withProject("read", async (req, res, id) => {
    const def = defOr404(req, res);
    const no = noOr400(req, res);
    if (!def || no === null) return;
    const row = await loadOne(id, def.key, no);
    if (!row) return res.status(404).json({ error: "Item not found" });
    const comments = (await db.query<{ id: number; body: string; at: Date; author: string }>(
      `SELECT c.id, c.body, c.at, u.display_name AS author FROM register_comments c JOIN users u ON u.id = c.author_id WHERE c.item_id = $1 ORDER BY c.id`, [row.id])).rows
      .map((c) => ({ id: c.id, body: c.body, author: c.author, at: new Date(c.at).toISOString() }));
    const history = (await db.query<{ field: string; old_value: string | null; new_value: string | null; at: Date; actor: string }>(
      `SELECT h.field, h.old_value, h.new_value, h.at, u.display_name AS actor FROM register_history h JOIN users u ON u.id = h.actor_id WHERE h.item_id = $1 ORDER BY h.id DESC`, [row.id])).rows
      .map((h) => ({ field: h.field, oldValue: h.old_value, newValue: h.new_value, actor: h.actor, at: new Date(h.at).toISOString() }));
    res.json({ item: toItem(def, row), comments, history, linked: def.key === "meeting_note" ? await linkedItems(id, no) : [] });
  }));

  app.patch(`${base}/:kind/:no`, withProject("write", async (req, res, id) => {
    const def = defOr404(req, res);
    const no = noOr400(req, res);
    if (!def || no === null) return;
    const row = await loadOne(id, def.key, no);
    if (!row) return res.status(404).json({ error: "Item not found" });
    if (row.archived_at) return res.status(409).json({ error: "Archived items must be restored before editing" });
    const p = parse(def, req.body ?? {});
    if ("error" in p) return res.status(400).json({ error: p.error });
    const before = toItem(def, row);
    const next = {
      title: p.common.title ?? before.title, description: p.common.description ?? before.description, owner: p.common.owner ?? before.owner,
      status: p.common.status ?? before.status, priority: p.common.priority !== undefined ? p.common.priority : before.priority,
      date: p.common.date !== undefined ? p.common.date : before.date, fields: { ...before.fields, ...p.fields } as Fields,
    };
    if (def.key === "action") {
      if (next.status === "Completed" && !next.fields.completionDate) next.fields.completionDate = today();
      else if (next.status !== "Completed" && before.status === "Completed" && p.fields.completionDate === undefined) next.fields.completionDate = null;
    }
    const changes: { field: string; o: string | null; n: string | null }[] = [];
    const show = (v: unknown, rich: boolean) => (v === null || v === undefined || v === "" ? null : rich ? "(edited)" : String(v));
    for (const k of ["title", "owner", "status", "priority", "date"] as const) if (before[k] !== next[k]) changes.push({ field: k, o: show(before[k], false), n: show(next[k], false) });
    if (before.description !== next.description) changes.push({ field: "description", o: "(previous)", n: "(edited)" });
    for (const f of def.fields) {
      const o = before.fields[f.key] ?? null;
      const n = next.fields[f.key] ?? null;
      if (o !== n && !(o === null && n === "") && !(o === "" && n === null)) changes.push({ field: f.key, o: show(o, f.type === "rich"), n: show(n, f.type === "rich") });
    }
    if (changes.length === 0) return res.json(before);
    const upd = await db.query<DbRow>(
      `UPDATE register_items SET title=$1, description=$2, owner=$3, status=$4, priority=$5, key_date=$6, fields=$7, updated_at=now() WHERE id=$8 RETURNING ${COLS}`,
      [next.title, next.description, next.owner, next.status, next.priority, next.date, JSON.stringify(next.fields), row.id],
    );
    for (const c of changes) {
      await db.query(`INSERT INTO register_history (item_id, field, old_value, new_value, actor_id, at) VALUES ($1,$2,$3,$4,$5,now())`, [row.id, c.field, c.o, c.n, req.user!.id]);
    }
    await audit(db, req.user!.id, `update-${def.key}`, "project", toCode(id), before.code);
    res.json(toItem(def, upd.rows[0]));
  }));

  for (const [path, archive] of [["archive", true], ["restore", false]] as const) {
    app.post(`${base}/:kind/:no/${path}`, withProject("write", async (req, res, id) => {
      const def = defOr404(req, res);
      const no = noOr400(req, res);
      if (!def || no === null) return;
      const row = await loadOne(id, def.key, no);
      if (!row) return res.status(404).json({ error: "Item not found" });
      if (!!row.archived_at === archive) return res.status(409).json({ error: archive ? "Already archived" : "Not archived" });
      const upd = await db.query<DbRow>(`UPDATE register_items SET archived_at = ${archive ? "now()" : "NULL"}, updated_at = now() WHERE id = $1 RETURNING ${COLS}`, [row.id]);
      await db.query(`INSERT INTO register_history (item_id, field, old_value, new_value, actor_id, at) VALUES ($1,'archived',$2,$3,$4,now())`, [row.id, archive ? "No" : "Yes", archive ? "Yes" : "No", req.user!.id]);
      await audit(db, req.user!.id, `${path}-${def.key}`, "project", toCode(id), `${def.prefix}-${pad(no)}`);
      res.json(toItem(def, upd.rows[0]));
    }));
  }

  app.post(`${base}/:kind/:no/comments`, withProject("write", async (req, res, id) => {
    const def = defOr404(req, res);
    const no = noOr400(req, res);
    if (!def || no === null) return;
    const body = req.body?.body;
    if (typeof body !== "string" || !body.trim() || body.length > 2000) return res.status(400).json({ error: "comment of 1-2000 characters required" });
    const row = await loadOne(id, def.key, no);
    if (!row) return res.status(404).json({ error: "Item not found" });
    await db.query(`INSERT INTO register_comments (item_id, body, author_id, at) VALUES ($1,$2,$3,now())`, [row.id, body.trim(), req.user!.id]);
    await audit(db, req.user!.id, `comment-${def.key}`, "project", toCode(id), `${def.prefix}-${pad(no)}`);
    res.status(201).json({ ok: true });
  }));

  // Creates an action or decision from a meeting note, linked to it, without retyping.
  app.post(`${base}/meeting_note/:no/promote`, withProject("write", async (req, res, id) => {
    const no = noOr400(req, res);
    if (no === null) return;
    const note = await loadOne(id, "meeting_note", no);
    if (!note || note.archived_at) return res.status(404).json({ error: "Meeting note not found" });
    const kind = req.body?.kind;
    const def = kind === "action" || kind === "decision" ? kindDef(kind) : undefined;
    if (!def) return res.status(400).json({ error: "kind must be action or decision" });
    const title = typeof req.body?.title === "string" ? req.body.title.trim().toLowerCase() : "";
    if (title) {
      for (const r of await loadRows(id, def.key)) {
        const i = toItem(def, r);
        if (!i.archived && i.fields.sourceNote === no && i.title.toLowerCase() === title) {
          return res.status(409).json({ error: `Already created from this note as ${i.code}`, code: i.code });
        }
      }
    }
    const r = await create(db, req.user!.id, id, def, { title: req.body?.title, owner: req.body?.owner, date: req.body?.date }, { sourceNote: no });
    if ("error" in r) return res.status(400).json({ error: r.error });
    res.status(201).json(r.item);
  }));
}
