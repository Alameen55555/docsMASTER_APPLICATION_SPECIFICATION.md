import type { Application, RequestHandler, Request, Response } from "express";
import type { Db } from "./db.js";
import { audit } from "./projects.js";

type Wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => RequestHandler;

export const CAN_EDIT_ROLE = "System Administrator";
export const REVIEW_STATUSES = ["Seeded - needs review", "Needs definition", "Reviewed"];

interface Row { id: number; acronym: string; full_term: string; definition: string; category: string; related: string; reference_url: string; review_status: string; updated_at: string }
const COLS = `id, acronym, full_term, definition, category, related, reference_url, review_status, updated_at`;
const toEntry = (r: Row) => ({
  id: r.id, acronym: r.acronym, fullTerm: r.full_term, definition: r.definition, category: r.category,
  related: JSON.parse(r.related) as string[], referenceUrl: r.reference_url || null, reviewStatus: r.review_status, updatedAt: String(r.updated_at),
});

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

function parse(b: Record<string, unknown>, partial: boolean) {
  const out: { acronym?: string; fullTerm?: string; definition?: string; category?: string; related?: string[]; referenceUrl?: string } = {};
  const req = (key: "acronym" | "fullTerm" | "definition" | "category", max: number, label: string) => {
    if (partial && b[key] === undefined) return null;
    const v = text(b[key], max);
    if (!v) return `${label} is required`;
    out[key] = v;
    return null;
  };
  const err = req("acronym", 30, "acronym") ?? req("fullTerm", 200, "full term") ?? req("definition", 2000, "definition") ?? req("category", 60, "category");
  if (err) return { error: err } as const;
  if (b.related !== undefined) {
    if (!Array.isArray(b.related) || b.related.length > 20 || b.related.some((x) => typeof x !== "string" || x.length > 50)) return { error: "related must be a list of up to 20 short terms" } as const;
    out.related = [...new Set((b.related as string[]).map((x) => x.trim()).filter(Boolean))];
  }
  if (b.referenceUrl !== undefined) {
    const u = text(b.referenceUrl, 500);
    if (u) {
      let ok = false;
      try { ok = ["http:", "https:"].includes(new URL(u).protocol); } catch { /* invalid */ }
      if (!ok) return { error: "referenceUrl must be an http or https URL" } as const;
    }
    out.referenceUrl = u;
  }
  return { value: out } as const;
}

export function registerAcronyms(app: Application, db: Db, wrap: Wrap) {
  const admin: RequestHandler = (req, res, next) => {
    if (req.user?.role !== CAN_EDIT_ROLE) return res.status(403).json({ error: "Only system administrators can change shared definitions" });
    next();
  };
  const dup = async (acronym: string, fullTerm: string, exceptId?: number) =>
    (await db.query<{ id: number }>(`SELECT id FROM acronyms WHERE archived_at IS NULL AND lower(acronym) = $1 AND lower(full_term) = $2`, [acronym.toLowerCase(), fullTerm.toLowerCase()]))
      .rows.some((r) => r.id !== exceptId);
  const load = async (id: number) => (await db.query<Row>(`SELECT ${COLS} FROM acronyms WHERE id = $1 AND archived_at IS NULL`, [id])).rows[0];

  app.get("/api/acronyms", wrap(async (req, res) => {
    const q = text(req.query.q, 100).toLowerCase();
    const category = text(req.query.category, 60);
    const status = text(req.query.status, 40);
    const all = (await db.query<Row>(`SELECT ${COLS} FROM acronyms WHERE archived_at IS NULL`)).rows.map(toEntry);
    const items = all
      .filter((e) => (!category || e.category === category) && (!status || e.reviewStatus === status)
        && (!q || [e.acronym, e.fullTerm, e.definition, e.category, ...e.related].some((s) => s.toLowerCase().includes(q))))
      .sort((a, b) => a.acronym.toLowerCase().localeCompare(b.acronym.toLowerCase()) || a.fullTerm.localeCompare(b.fullTerm));
    res.json({
      canEdit: req.user!.role === CAN_EDIT_ROLE, categories: [...new Set(all.map((e) => e.category))].sort(), reviewStatuses: REVIEW_STATUSES,
      total: all.length, items,
    });
  }));

  app.post("/api/acronyms", admin, wrap(async (req, res) => {
    const p = parse(req.body ?? {}, false);
    if ("error" in p) return res.status(400).json({ error: p.error });
    const v = p.value;
    if (await dup(v.acronym!, v.fullTerm!)) return res.status(409).json({ error: "That acronym and full term already exist" });
    const r = await db.query<Row>(
      `INSERT INTO acronyms (acronym, full_term, definition, category, related, reference_url, review_status, created_by, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,'Reviewed',$7,now()) RETURNING ${COLS}`,
      [v.acronym, v.fullTerm, v.definition, v.category, JSON.stringify(v.related ?? []), v.referenceUrl ?? "", req.user!.id],
    );
    await audit(db, req.user!.id, "create-acronym", "acronym", String(r.rows[0].id), v.acronym);
    res.status(201).json(toEntry(r.rows[0]));
  }));

  app.patch("/api/acronyms/:id", admin, wrap(async (req, res) => {
    const id = Number(req.params.id);
    const cur = Number.isInteger(id) ? await load(id) : undefined;
    if (!cur) return res.status(404).json({ error: "Not found" });
    const p = parse(req.body ?? {}, true);
    if ("error" in p) return res.status(400).json({ error: p.error });
    const v = p.value;
    const m = {
      acronym: v.acronym ?? cur.acronym, fullTerm: v.fullTerm ?? cur.full_term, definition: v.definition ?? cur.definition, category: v.category ?? cur.category,
      related: v.related ? JSON.stringify(v.related) : cur.related, url: v.referenceUrl ?? cur.reference_url,
    };
    if (await dup(m.acronym, m.fullTerm, id)) return res.status(409).json({ error: "That acronym and full term already exist" });
    // An edited definition needs a fresh review unless the editor marks it reviewed.
    await db.query(`UPDATE acronyms SET acronym=$1, full_term=$2, definition=$3, category=$4, related=$5, reference_url=$6, review_status='Reviewed', updated_at=now() WHERE id=$7`,
      [m.acronym, m.fullTerm, m.definition, m.category, m.related, m.url, id]);
    await audit(db, req.user!.id, "update-acronym", "acronym", String(id), m.acronym);
    res.json(toEntry((await load(id))!));
  }));

  app.post("/api/acronyms/:id/review", admin, wrap(async (req, res) => {
    const id = Number(req.params.id);
    const cur = Number.isInteger(id) ? await load(id) : undefined;
    if (!cur) return res.status(404).json({ error: "Not found" });
    if (cur.review_status === "Needs definition") return res.status(409).json({ error: "Edit the entry to supply a definition before marking it reviewed" });
    await db.query(`UPDATE acronyms SET review_status='Reviewed', updated_at=now() WHERE id=$1`, [id]);
    await audit(db, req.user!.id, "review-acronym", "acronym", String(id), cur.acronym);
    res.json(toEntry((await load(id))!));
  }));

  app.delete("/api/acronyms/:id", admin, wrap(async (req, res) => {
    const id = Number(req.params.id);
    const cur = Number.isInteger(id) ? await load(id) : undefined;
    if (!cur) return res.status(404).json({ error: "Not found" });
    await db.query(`UPDATE acronyms SET archived_at = now(), updated_at = now() WHERE id = $1`, [id]);
    await audit(db, req.user!.id, "archive-acronym", "acronym", String(id), cur.acronym);
    res.status(204).end();
  }));
}
