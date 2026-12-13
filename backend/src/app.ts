import express, { type NextFunction, type Request, type RequestHandler, type Response } from "express";
import cors from "cors";
import type { Db } from "./db.js";
import { requireAuth, type AuthConfig } from "./auth.js";
import { listUsers } from "./users.js";
import { registerPhase3 } from "./phase3.js";
import { registerSchedule } from "./schedule.js";
import { registerRegisters } from "./registers.js";
import { registerFiles } from "./files.js";
import { registerReports } from "./reports.js";
import { registerPortfolio } from "./portfolio.js";
import { registerClosure } from "./closure.js";
import { registerAcronyms } from "./acronyms.js";
import { rateLimit, securityHeaders } from "./hardening.js";
import { AI_DISABLED, registerAi, type AiConfig } from "./ai.js";
import {
  accessFor, archiveProject, canCreate, createProject, getProject, listMembers, listProjects,
  parseCode, removeMember, setMember, updateProject, validatePatch, type MemberRole,
} from "./projects.js";

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler => (req, res, next) => {
  fn(req, res).catch(next);
};

export function createApp(opts: { db: Db; auth: AuthConfig; corsOrigins?: string[]; ai?: AiConfig; rateLimitPerMin?: number; trustProxy?: boolean }) {
  const { db } = opts;
  const app = express();
  app.disable("x-powered-by");
  if (opts.trustProxy) app.set("trust proxy", 1);
  app.use(securityHeaders);
  if (opts.rateLimitPerMin) app.use("/api", rateLimit({ max: opts.rateLimitPerMin, windowMs: 60_000 }));
  app.use(cors({ origin: opts.corsOrigins ?? ["http://localhost:5173"] }));
  app.post("/api/projects/:id/files", express.json({ limit: "3.2mb" }));
  app.use(express.json({ limit: "100kb" }));

  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  app.get("/api/ready", wrap(async (_req, res) => {
    try {
      await db.query("SELECT 1");
      res.json({ status: "ready" });
    } catch {
      res.status(503).json({ status: "unavailable" });
    }
  }));
  app.get("/api/auth/config", (_req, res) => res.json({ mode: opts.auth.mode }));
  app.get("/api/auth/dev-users", wrap(async (_req, res) => {
    if (opts.auth.mode !== "dev") return res.status(404).json({ error: "Not found" });
    res.json(await listUsers(db));
  }));

  app.use("/api", requireAuth(db, opts.auth));

  app.get("/api/me", (req, res) => res.json(req.user));

  app.get("/api/projects", wrap(async (req, res) => {
    res.json(await listProjects(db, req.user!, String(req.query.q ?? "")));
  }));

  app.post("/api/projects", wrap(async (req, res) => {
    if (!canCreate(req.user!)) return res.status(403).json({ error: "Not permitted to create projects" });
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    if (!name || name.length > 200) return res.status(400).json({ error: "A name of 1-200 characters is required" });
    const customer = typeof req.body?.customer === "string" ? req.body.customer.trim().slice(0, 200) : undefined;
    res.status(201).json(await createProject(db, req.user!, name, customer));
  }));

  // Resolves :id and enforces project-level access in the backend.
  const withProject = (need: "read" | "write", fn: (req: Request, res: Response, id: number) => Promise<unknown>) =>
    wrap(async (req, res) => {
      const id = parseCode(String(req.params.id));
      if (id === null) return res.status(404).json({ error: "Project not found" });
      const access = await accessFor(db, req.user!, id);
      if (access === "none") return res.status(404).json({ error: "Project not found" });
      if (need === "write" && access !== "write") return res.status(403).json({ error: "Forbidden" });
      await fn(req, res, id);
    });

  app.get("/api/projects/:id", withProject("read", async (_req, res, id) => res.json(await getProject(db, id))));

  app.patch("/api/projects/:id", withProject("write", async (req, res, id) => {
    const v = validatePatch(req.body);
    if (!v.ok) return res.status(400).json({ error: v.error });
    res.json(await updateProject(db, req.user!, id, v.patch));
  }));

  app.delete("/api/projects/:id", withProject("write", async (req, res, id) => {
    await archiveProject(db, req.user!, id);
    res.status(204).end();
  }));

  app.get("/api/projects/:id/members", withProject("read", async (_req, res, id) => res.json(await listMembers(db, id))));

  app.put("/api/projects/:id/members/:userId", withProject("write", async (req, res, id) => {
    const userId = Number(req.params.userId);
    const role = req.body?.memberRole as MemberRole;
    if (!Number.isInteger(userId) || !["Manager", "Contributor", "Reader"].includes(role)) {
      return res.status(400).json({ error: "valid userId and memberRole required" });
    }
    const exists = await db.query(`SELECT 1 AS x FROM users WHERE id = $1 AND active = TRUE`, [userId]);
    if (!exists.rows[0]) return res.status(400).json({ error: "Unknown user" });
    await setMember(db, req.user!, id, userId, role);
    res.json(await listMembers(db, id));
  }));

  app.delete("/api/projects/:id/members/:userId", withProject("write", async (req, res, id) => {
    await removeMember(db, req.user!, id, Number(req.params.userId));
    res.status(204).end();
  }));

  registerPhase3(app, db, withProject, wrap);
  registerSchedule(app, db, withProject);
  registerRegisters(app, db, withProject, wrap);
  registerFiles(app, db, withProject);
  registerReports(app, db, withProject, wrap);
  registerClosure(app, db, withProject, wrap);
  registerAcronyms(app, db, wrap);
  registerAi(app, db, opts.ai ?? AI_DISABLED, withProject, wrap);
  registerPortfolio(app, db, wrap);
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = (err as { status?: number }).status;
    if (status === 413) return res.status(413).json({ error: "Payload too large" });
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  });
  return app;
}
