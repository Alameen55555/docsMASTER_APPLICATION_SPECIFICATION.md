import type { Application, Request, Response } from "express";
import type { Db } from "./db.js";
import { audit, toCode } from "./projects.js";

type WithProject = (need: "read" | "write", fn: (req: Request, res: Response, id: number) => Promise<unknown>) => any;

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const ALLOWED_EXT = ["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "csv", "txt", "png", "jpg", "jpeg", "gif", "zip"];
const SECTION = /^[a-z0-9_:-]{1,60}$/;

const extOf = (name: string) => name.split(".").pop()?.toLowerCase() ?? "";
// Keeps downloads and the audit trail free of path or header-breaking characters.
const cleanName = (name: string) => name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").trim().slice(0, 150);

export function registerFiles(app: Application, db: Db, withProject: WithProject) {
  const base = "/api/projects/:id/files";

  app.get(base, withProject("read", async (req, res, id) => {
    const section = String(req.query.section ?? "");
    if (!SECTION.test(section)) return res.status(400).json({ error: "valid section required" });
    const rows = (await db.query<{ id: number; name: string; size: number; at: Date; uploader: string }>(
      `SELECT f.id, f.name, f.size, f.at, u.display_name AS uploader FROM project_files f JOIN users u ON u.id = f.uploaded_by
       WHERE f.project_id = $1 AND f.section = $2 AND f.deleted_at IS NULL ORDER BY f.id DESC`, [id, section])).rows;
    res.json(rows.map((r) => ({ id: r.id, name: r.name, size: r.size, at: r.at, uploadedBy: r.uploader })));
  }));

  // Content is sent as base64 JSON (pg-mem has no bytea); extension allow-list and size cap are enforced here.
  app.post(base, withProject("write", async (req, res, id) => {
    const { section, name, content } = req.body ?? {};
    if (typeof section !== "string" || !SECTION.test(section)) return res.status(400).json({ error: "valid section required" });
    if (typeof name !== "string" || !cleanName(name)) return res.status(400).json({ error: "file name required" });
    const fileName = cleanName(name);
    if (!ALLOWED_EXT.includes(extOf(fileName))) return res.status(400).json({ error: `File type not allowed. Allowed: ${ALLOWED_EXT.join(", ")}` });
    if (typeof content !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(content)) return res.status(400).json({ error: "content must be base64" });
    const size = Buffer.from(content, "base64").length;
    if (size === 0) return res.status(400).json({ error: "File is empty" });
    if (size > MAX_FILE_BYTES) return res.status(413).json({ error: `File too large (max ${MAX_FILE_BYTES / 1024 / 1024} MB)` });
    const ins = await db.query<{ id: number }>(
      `INSERT INTO project_files (project_id, section, name, size, content, uploaded_by, at) VALUES ($1,$2,$3,$4,$5,$6,now()) RETURNING id`,
      [id, section, fileName, size, content, req.user!.id]);
    await audit(db, req.user!.id, "upload-file", "project", toCode(id), fileName);
    res.status(201).json({ id: ins.rows[0].id, name: fileName, size });
  }));

  app.get(`${base}/:fileId`, withProject("read", async (req, res, id) => {
    const row = (await db.query<{ name: string; content: string }>(
      `SELECT name, content FROM project_files WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL`, [Number(req.params.fileId), id])).rows[0];
    if (!row) return res.status(404).json({ error: "File not found" });
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Disposition", `attachment; filename="${row.name.replace(/[^\x20-\x7e]/g, "_")}"`);
    res.send(Buffer.from(row.content, "base64"));
  }));

  app.delete(`${base}/:fileId`, withProject("write", async (req, res, id) => {
    const row = (await db.query<{ name: string }>(
      `UPDATE project_files SET deleted_at = now() WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL RETURNING name`, [Number(req.params.fileId), id])).rows[0];
    if (!row) return res.status(404).json({ error: "File not found" });
    await audit(db, req.user!.id, "delete-file", "project", toCode(id), row.name);
    res.status(204).end();
  }));
}
