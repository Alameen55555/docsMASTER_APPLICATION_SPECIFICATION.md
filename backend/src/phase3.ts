import express, { type Application, type Request, type RequestHandler, type Response } from "express";
import type { Db } from "./db.js";
import { accessFor, audit, getProject, isAdmin, toCode } from "./projects.js";
import { SECTION_KEYS, getSections, getTemplates, saveSection, saveTemplate } from "./content.js";
import type { User } from "./users.js";
import { scheduleSnapshot } from "./schedule.js";

type Need = "read" | "write";
type WithProject = (need: Need, fn: (req: Request, res: Response, id: number) => Promise<unknown>) => RequestHandler;
type Wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => RequestHandler;

const IMAGE_MAX = 5 * 1024 * 1024;
const ABOUT_IMAGE = "about_image";
const AUTH_STATUSES = ["Pending", "Approved", "Rejected", "Conditionally Approved"];

const ABOUT_DEFAULTS: Record<string, string> = {
  version: "0.3.0",
  releaseDate: "2026-12-12",
  owner: "Lumen Public Sector PMO (placeholder)",
  supportContact: "support@example.invalid",
  updatedDate: "2026-12-12",
};

export function detectImageType(b: Buffer): string | null {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

async function aboutInfo(db: Db) {
  const { rows } = await db.query<{ key: string; value: string }>(`SELECT key, value FROM application_settings`);
  const info = { ...ABOUT_DEFAULTS };
  for (const r of rows) if (r.key in info) info[r.key] = r.value;
  return info;
}

async function setSetting(db: Db, key: string, value: string) {
  const upd = await db.query(`UPDATE application_settings SET value = $1, updated_at = now() WHERE key = $2 RETURNING key`, [value, key]);
  if (!upd.rows[0]) await db.query(`INSERT INTO application_settings (key, value, updated_at) VALUES ($1,$2,now())`, [key, value]);
}

export function registerPhase3(app: Application, db: Db, withProject: WithProject, wrap: Wrap) {
  const needAdmin = (user: User, res: Response) => {
    if (isAdmin(user)) return true;
    res.status(403).json({ error: "Administrator role required" });
    return false;
  };

  // ---- About ----
  app.get("/api/about", wrap(async (_req, res) => res.json(await aboutInfo(db))));

  app.put("/api/about", wrap(async (req, res) => {
    if (!needAdmin(req.user!, res)) return;
    const b = req.body ?? {};
    for (const k of Object.keys(ABOUT_DEFAULTS)) {
      if (b[k] === undefined) continue;
      if (typeof b[k] !== "string" || !b[k].trim() || b[k].length > 200) return res.status(400).json({ error: `${k} must be 1-200 characters` });
    }
    for (const k of Object.keys(ABOUT_DEFAULTS)) if (typeof b[k] === "string") await setSetting(db, k, b[k].trim());
    await audit(db, req.user!.id, "update-about", "about", "about");
    res.json(await aboutInfo(db));
  }));

  const imageRow = async () =>
    (await db.query<{ state: string; content_type: string | null; data_base64: string | null; updated_at: Date | null }>(
      `SELECT state, content_type, data_base64, updated_at FROM about_page_assets WHERE asset_key = $1`,
      [ABOUT_IMAGE],
    )).rows[0];

  app.get("/api/about/image/meta", wrap(async (_req, res) => {
    const r = await imageRow();
    res.json({
      state: r?.state ?? "default",
      contentType: r?.content_type ?? null,
      updatedAt: r?.updated_at ? new Date(r.updated_at).toISOString() : null,
    });
  }));

  app.get("/api/about/image", wrap(async (_req, res) => {
    const r = await imageRow();
    if (!r || r.state !== "custom" || !r.data_base64 || !r.content_type) return res.status(404).json({ error: "No custom image" });
    res.set("Content-Type", r.content_type).set("X-Content-Type-Options", "nosniff").set("Cache-Control", "private, no-cache");
    res.send(Buffer.from(r.data_base64, "base64"));
  }));

  app.put(
    "/api/about/image",
    express.raw({ type: () => true, limit: IMAGE_MAX }),
    wrap(async (req, res) => {
      if (!needAdmin(req.user!, res)) return;
      const body = req.body;
      if (!Buffer.isBuffer(body) || body.length === 0) return res.status(400).json({ error: "Image body required" });
      const type = detectImageType(body);
      if (!type) return res.status(415).json({ error: "Only PNG, JPEG or WebP images are accepted" });
      const exists = await imageRow();
      if (exists) {
        await db.query(`UPDATE about_page_assets SET state = 'custom', content_type = $1, data_base64 = $2, updated_by = $3, updated_at = now() WHERE asset_key = $4`, [type, body.toString("base64"), req.user!.id, ABOUT_IMAGE]);
      } else {
        await db.query(`INSERT INTO about_page_assets (asset_key, state, content_type, data_base64, updated_by, updated_at) VALUES ($1,'custom',$2,$3,$4,now())`, [ABOUT_IMAGE, type, body.toString("base64"), req.user!.id]);
      }
      await audit(db, req.user!.id, "upload-about-image", "about", ABOUT_IMAGE, `${type} ${body.length}B`);
      res.json({ state: "custom", contentType: type });
    }),
  );

  app.delete("/api/about/image", wrap(async (req, res) => {
    if (!needAdmin(req.user!, res)) return;
    const mode = req.query.mode;
    if (mode !== "restore" && mode !== "remove") return res.status(400).json({ error: "mode must be restore or remove" });
    const exists = await imageRow();
    if (mode === "restore") {
      await db.query(`DELETE FROM about_page_assets WHERE asset_key = $1`, [ABOUT_IMAGE]);
    } else if (exists) {
      await db.query(`UPDATE about_page_assets SET state = 'removed', content_type = NULL, data_base64 = NULL, updated_by = $1, updated_at = now() WHERE asset_key = $2`, [req.user!.id, ABOUT_IMAGE]);
    } else {
      await db.query(`INSERT INTO about_page_assets (asset_key, state, updated_by, updated_at) VALUES ($1,'removed',$2,now())`, [ABOUT_IMAGE, req.user!.id]);
    }
    await audit(db, req.user!.id, `${mode}-about-image`, "about", ABOUT_IMAGE);
    res.json({ state: mode === "restore" ? "default" : "removed" });
  }));

  // ---- Templates ----
  app.get("/api/templates", wrap(async (_req, res) => res.json(await getTemplates(db))));

  app.put("/api/templates/:key", wrap(async (req, res) => {
    if (!needAdmin(req.user!, res)) return;
    const key = String(req.params.key);
    if (!SECTION_KEYS.includes(key)) return res.status(404).json({ error: "Unknown section" });
    if (typeof req.body?.content !== "string" || req.body.content.length > 200000) return res.status(400).json({ error: "content required" });
    await saveTemplate(db, req.user!, key, req.body.content);
    res.json(await getTemplates(db));
  }));

  // ---- Sections ----
  app.get("/api/projects/:id/access", withProject("read", async (req, res, id) => res.json({ access: await accessFor(db, req.user!, id) })));

  app.get("/api/projects/:id/sections", withProject("read", async (_req, res, id) => res.json(await getSections(db, id))));

  app.put("/api/projects/:id/sections/:key", withProject("write", async (req, res, id) => {
    const key = String(req.params.key);
    if (!SECTION_KEYS.includes(key)) return res.status(404).json({ error: "Unknown section" });
    const b = req.body ?? {};
    if (b.content !== undefined && (typeof b.content !== "string" || b.content.length > 500000)) return res.status(400).json({ error: "content invalid or too long" });
    if (b.enabled !== undefined && typeof b.enabled !== "boolean") return res.status(400).json({ error: "enabled must be boolean" });
    if (b.version !== undefined && !Number.isInteger(b.version)) return res.status(400).json({ error: "version must be an integer" });
    const r = await saveSection(db, req.user!, id, key, b);
    if (!r.ok) return res.status(409).json({ error: "Section was changed by someone else", current: r.section });
    res.json(r.section);
  }));

  // ---- Stakeholders ----
  type SRow = { id: number; name: string; role: string; organization: string | null; email: string | null; influence: string | null; notes: string | null };
  const sOut = (r: SRow) => ({ id: r.id, name: r.name, role: r.role, organization: r.organization, email: r.email, influence: r.influence, notes: r.notes });
  const INFLUENCE = ["Low", "Medium", "High"];

  const parseStakeholder = (b: Record<string, unknown>, partial: boolean): { error: string } | { v: Record<string, string | null> } => {
    const v: Record<string, string | null> = {};
    for (const [k, max, required] of [["name", 200, true], ["role", 200, true], ["organization", 200, false], ["email", 200, false], ["notes", 2000, false]] as const) {
      if (b[k] === undefined) {
        if (required && !partial) return { error: `${k} is required` };
        continue;
      }
      if (b[k] === null && !required) { v[k] = null; continue; }
      if (typeof b[k] !== "string" || (required && !(b[k] as string).trim()) || (b[k] as string).length > max) return { error: `${k} is invalid` };
      v[k] = (b[k] as string).trim() || null;
    }
    if (b.influence !== undefined) {
      if (b.influence !== null && !INFLUENCE.includes(b.influence as string)) return { error: "invalid influence" };
      v.influence = (b.influence as string | null) ?? null;
    }
    return { v };
  };

  const listStakeholders = async (id: number) =>
    (await db.query<SRow>(`SELECT id, name, role, organization, email, influence, notes FROM stakeholders WHERE project_id = $1 AND archived_at IS NULL ORDER BY id`, [id])).rows.map(sOut);

  app.get("/api/projects/:id/stakeholders", withProject("read", async (_req, res, id) => res.json(await listStakeholders(id))));

  app.post("/api/projects/:id/stakeholders", withProject("write", async (req, res, id) => {
    const p = parseStakeholder(req.body ?? {}, false);
    if ("error" in p) return res.status(400).json({ error: p.error });
    const v = p.v;
    const ins = await db.query<SRow>(
      `INSERT INTO stakeholders (project_id, name, role, organization, email, influence, notes) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, name, role, organization, email, influence, notes`,
      [id, v.name, v.role, v.organization ?? null, v.email ?? null, v.influence ?? null, v.notes ?? null],
    );
    await audit(db, req.user!.id, "add-stakeholder", "project", toCode(id), v.name ?? "");
    res.status(201).json(sOut(ins.rows[0]));
  }));

  app.patch("/api/projects/:id/stakeholders/:sid", withProject("write", async (req, res, id) => {
    const sid = Number(req.params.sid);
    const p = parseStakeholder(req.body ?? {}, true);
    if ("error" in p) return res.status(400).json({ error: p.error });
    const cols = Object.keys(p.v);
    if (!Number.isInteger(sid) || cols.length === 0) return res.status(400).json({ error: "valid stakeholder and fields required" });
    const upd = await db.query<SRow>(
      `UPDATE stakeholders SET ${cols.map((c, i) => `${c} = $${i + 1}`).join(", ")} WHERE id = $${cols.length + 1} AND project_id = $${cols.length + 2} AND archived_at IS NULL RETURNING id, name, role, organization, email, influence, notes`,
      [...cols.map((c) => p.v[c]), sid, id],
    );
    if (!upd.rows[0]) return res.status(404).json({ error: "Stakeholder not found" });
    await audit(db, req.user!.id, "update-stakeholder", "project", toCode(id), String(sid));
    res.json(sOut(upd.rows[0]));
  }));

  app.delete("/api/projects/:id/stakeholders/:sid", withProject("write", async (req, res, id) => {
    const sid = Number(req.params.sid);
    const upd = await db.query(`UPDATE stakeholders SET archived_at = now() WHERE id = $1 AND project_id = $2 AND archived_at IS NULL RETURNING id`, [sid, id]);
    if (!upd.rows[0]) return res.status(404).json({ error: "Stakeholder not found" });
    await audit(db, req.user!.id, "archive-stakeholder", "project", toCode(id), String(sid));
    res.status(204).end();
  }));

  // ---- Authorization (status history, not an e-signature) ----
  const listAuth = async (id: number) =>
    (await db.query<{ id: number; status: string; note: string | null; decided_at: Date; decided_by: string }>(
      `SELECT a.id, a.status, a.note, a.decided_at, u.display_name AS decided_by FROM authorization_records a JOIN users u ON u.id = a.decided_by WHERE a.project_id = $1 ORDER BY a.id DESC`,
      [id],
    )).rows.map((r) => ({ id: r.id, status: r.status, note: r.note, decidedBy: r.decided_by, decidedAt: new Date(r.decided_at).toISOString() }));

  app.get("/api/projects/:id/authorization", withProject("read", async (_req, res, id) => {
    const history = await listAuth(id);
    res.json({ current: history[0]?.status ?? "Pending", history });
  }));

  app.post("/api/projects/:id/authorization", withProject("write", async (req, res, id) => {
    const status = req.body?.status;
    const note = req.body?.note;
    if (!AUTH_STATUSES.includes(status)) return res.status(400).json({ error: "invalid status" });
    if (note !== undefined && note !== null && (typeof note !== "string" || note.length > 2000)) return res.status(400).json({ error: "invalid note" });
    await db.query(`INSERT INTO authorization_records (project_id, status, note, decided_by, decided_at) VALUES ($1,$2,$3,$4,now())`, [id, status, note ?? null, req.user!.id]);
    await audit(db, req.user!.id, "authorization", "project", toCode(id), status);
    const history = await listAuth(id);
    res.status(201).json({ current: history[0].status, history });
  }));

  // ---- Baselines (immutable: no update or delete routes) ----
  const listBaselines = async (id: number) =>
    (await db.query<{ id: number; version: number; name: string; description: string | null; approved_at: Date; approved_by: string }>(
      `SELECT b.id, b.version, b.name, b.description, b.approved_at, u.display_name AS approved_by FROM project_baselines b JOIN users u ON u.id = b.approved_by WHERE b.project_id = $1 ORDER BY b.version`,
      [id],
    )).rows.map((r) => ({ id: r.id, version: r.version, name: r.name, description: r.description, approvedBy: r.approved_by, approvedAt: new Date(r.approved_at).toISOString() }));

  app.get("/api/projects/:id/baselines", withProject("read", async (_req, res, id) => res.json(await listBaselines(id))));

  app.get("/api/projects/:id/baselines/:version", withProject("read", async (req, res, id) => {
    const r = await db.query<{ snapshot: string }>(`SELECT snapshot FROM project_baselines WHERE project_id = $1 AND version = $2`, [id, Number(req.params.version)]);
    if (!r.rows[0]) return res.status(404).json({ error: "Baseline not found" });
    res.json(JSON.parse(r.rows[0].snapshot));
  }));

  app.post("/api/projects/:id/baselines", withProject("write", async (req, res, id) => {
    const name = req.body?.name;
    const description = req.body?.description;
    if (typeof name !== "string" || !name.trim() || name.length > 200) return res.status(400).json({ error: "name of 1-200 characters required" });
    if (description !== undefined && description !== null && (typeof description !== "string" || description.length > 2000)) return res.status(400).json({ error: "invalid description" });
    const max = await db.query<{ v: number | null }>(`SELECT MAX(version) AS v FROM project_baselines WHERE project_id = $1`, [id]);
    const version = (max.rows[0]?.v ?? 0) + 1;
    // Cost data joins the snapshot when that module exists. The schedule is the computed dates at approval time.
    const snapshot = JSON.stringify({ project: await getProject(db, id), sections: await getSections(db, id), stakeholders: await listStakeholders(id), schedule: await scheduleSnapshot(db, id) });
    await db.query(
      `INSERT INTO project_baselines (project_id, version, name, description, approved_by, approved_at, snapshot) VALUES ($1,$2,$3,$4,$5,now(),$6)`,
      [id, version, name.trim(), description ?? null, req.user!.id, snapshot],
    );
    await audit(db, req.user!.id, "create-baseline", "project", toCode(id), `v${version}`);
    res.status(201).json(await listBaselines(id));
  }));
}
