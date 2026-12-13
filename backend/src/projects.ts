import type { Db } from "./db.js";
import { sanitizeRich } from "./sanitize.js";
import type { User } from "./users.js";

export interface Project {
  id: string;
  name: string;
  manager: string;
  customer: string;
  status: string;
  health: string;
  progress: number;
  sponsor: string | null;
  priority: string | null;
  startDate: string | null;
  targetDate: string | null;
  programName: string | null;
  portfolioName: string | null;
  description: string | null;
  justification: string | null;
  objectives: string | null;
  scope: string | null;
}

export type MemberRole = "Manager" | "Contributor" | "Reader";
const ADMINS = ["System Administrator", "Portfolio Administrator"];
const CREATORS = [...ADMINS, "Program Manager", "Project Manager"];

interface Row {
  id: number;
  name: string;
  customer: string;
  status: string;
  health: string;
  progress: number;
  manager: string | null;
  sponsor: string | null;
  priority: string | null;
  start_date: string | null;
  target_date: string | null;
  program_name: string | null;
  portfolio_name: string | null;
  description: string | null;
  justification: string | null;
  objectives: string | null;
  scope: string | null;
}

export const toCode = (n: number) => `PRJ-${String(n).padStart(3, "0")}`;
export const parseCode = (s: string): number | null => {
  const m = /^PRJ-(\d+)$/.exec(s);
  return m ? Number(m[1]) : null;
};
const toProject = (r: Row): Project => ({
  id: toCode(r.id),
  name: r.name,
  manager: r.manager ?? "Unassigned",
  customer: r.customer,
  status: r.status,
  health: r.health,
  progress: r.progress,
  sponsor: r.sponsor,
  priority: r.priority,
  startDate: r.start_date,
  targetDate: r.target_date,
  programName: r.program_name,
  portfolioName: r.portfolio_name,
  description: r.description,
  justification: r.justification,
  objectives: r.objectives,
  scope: r.scope,
});

export const isAdmin = (u: User) => ADMINS.includes(u.role);
export const canCreate = (u: User) => CREATORS.includes(u.role);

async function memberRole(db: Db, projectId: number, userId: number): Promise<MemberRole | null> {
  const { rows } = await db.query<{ member_role: MemberRole }>(
    `SELECT member_role FROM project_memberships WHERE project_id = $1 AND user_id = $2`,
    [projectId, userId],
  );
  return rows[0]?.member_role ?? null;
}

export type Access = "none" | "read" | "write";

// Authorization is evaluated here, in the backend, for every project operation.
export async function accessFor(db: Db, user: User, projectId: number): Promise<Access> {
  const exists = await db.query(`SELECT 1 AS x FROM projects WHERE id = $1 AND archived_at IS NULL`, [projectId]);
  if (!exists.rows[0]) return "none";
  if (isAdmin(user)) return "write";
  const role = await memberRole(db, projectId, user.id);
  if (!role) return "none";
  if (role === "Manager" && user.role !== "Read-Only User") return "write";
  return "read";
}

const SELECT = `SELECT p.id, p.name, p.customer, p.status, p.health, p.progress, m.display_name AS manager,
  p.sponsor, p.priority, p.start_date, p.target_date, p.program_name, p.portfolio_name, p.description, p.justification, p.objectives, p.scope
  FROM projects p LEFT JOIN users m ON m.id = p.manager_id`;

export async function listProjects(db: Db, user: User, q: string): Promise<Project[]> {
  const like = `%${q.toLowerCase()}%`;
  const sql = isAdmin(user)
    ? `${SELECT} WHERE p.archived_at IS NULL AND lower(p.name) LIKE $1 ORDER BY p.id`
    : `${SELECT} JOIN project_memberships pm ON pm.project_id = p.id AND pm.user_id = $2
       WHERE p.archived_at IS NULL AND lower(p.name) LIKE $1 ORDER BY p.id`;
  const { rows } = await db.query<Row>(sql, isAdmin(user) ? [like] : [like, user.id]);
  return rows.map(toProject);
}

export async function getProject(db: Db, id: number): Promise<Project | null> {
  const { rows } = await db.query<Row>(`${SELECT} WHERE p.id = $1 AND p.archived_at IS NULL`, [id]);
  return rows[0] ? toProject(rows[0]) : null;
}

export async function audit(db: Db, actorId: number, action: string, type: string, id: string, detail?: string) {
  await db.query(`INSERT INTO audit_events (actor_id, action, entity_type, entity_id, detail) VALUES ($1,$2,$3,$4,$5)`, [
    actorId, action, type, id, detail ?? null,
  ]);
}

export async function createProject(db: Db, user: User, name: string, customer?: string): Promise<Project> {
  const ins = await db.query<{ id: number }>(
    `INSERT INTO projects (name, customer, manager_id, created_by) VALUES ($1, $2, $3, $3) RETURNING id`,
    [name, customer || "TBD", user.id],
  );
  const id = ins.rows[0].id;
  await db.query(`INSERT INTO project_memberships (project_id, user_id, member_role) VALUES ($1, $2, 'Manager')`, [id, user.id]);
  await audit(db, user.id, "create", "project", toCode(id), name);
  return (await getProject(db, id))!;
}

export interface ProjectPatch {
  name?: string;
  customer?: string;
  status?: string;
  health?: string;
  progress?: number;
  sponsor?: string | null;
  priority?: string | null;
  start_date?: string | null;
  target_date?: string | null;
  program_name?: string | null;
  portfolio_name?: string | null;
  description?: string | null;
  justification?: string | null;
  objectives?: string | null;
  scope?: string | null;
}

export const STATUSES = ["Initiation", "Planning", "Execution", "Closure", "On Hold", "Closed"];
export const HEALTHS = ["Green", "Yellow", "Red"];
export const PRIORITIES = ["Low", "Medium", "High", "Critical"];

const TEXT_FIELDS: [string, keyof ProjectPatch, number][] = [
  ["sponsor", "sponsor", 200],
  ["programName", "program_name", 200],
  ["portfolioName", "portfolio_name", 200],
];
const RICH_FIELDS: [string, keyof ProjectPatch][] = [
  ["description", "description"],
  ["justification", "justification"],
  ["objectives", "objectives"],
  ["scope", "scope"],
];
const DATE_FIELDS: [string, keyof ProjectPatch][] = [
  ["startDate", "start_date"],
  ["targetDate", "target_date"],
];
const validDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

export function validatePatch(b: unknown): { ok: true; patch: ProjectPatch } | { ok: false; error: string } {
  if (typeof b !== "object" || b === null) return { ok: false, error: "Invalid body" };
  const o = b as Record<string, unknown>;
  const patch: ProjectPatch = {};
  const p = patch as Record<string, unknown>;
  for (const [k, col, max] of TEXT_FIELDS) {
    if (o[k] === undefined) continue;
    if (o[k] !== null && (typeof o[k] !== "string" || (o[k] as string).length > max)) return { ok: false, error: `${k} must be text up to ${max} characters` };
    p[col] = o[k] === null || !(o[k] as string).trim() ? null : (o[k] as string).trim();
  }
  for (const [k, col] of RICH_FIELDS) {
    if (o[k] === undefined) continue;
    if (o[k] !== null && (typeof o[k] !== "string" || (o[k] as string).length > 200000)) return { ok: false, error: `${k} is invalid or too long` };
    p[col] = o[k] === null ? null : sanitizeRich(o[k] as string);
  }
  for (const [k, col] of DATE_FIELDS) {
    if (o[k] === undefined) continue;
    if (o[k] !== null && o[k] !== "" && (typeof o[k] !== "string" || !validDate(o[k] as string))) return { ok: false, error: `${k} must be YYYY-MM-DD` };
    p[col] = o[k] ? o[k] : null;
  }
  if (o.priority !== undefined) {
    if (o.priority !== null && (typeof o.priority !== "string" || !PRIORITIES.includes(o.priority))) return { ok: false, error: "invalid priority" };
    patch.priority = (o.priority as string | null) ?? null;
  }
  if (patch.start_date && patch.target_date && patch.target_date < patch.start_date) return { ok: false, error: "targetDate must not be before startDate" };
  if (o.name !== undefined) {
    if (typeof o.name !== "string" || !o.name.trim() || o.name.length > 200) return { ok: false, error: "name must be 1-200 characters" };
    patch.name = o.name.trim();
  }
  if (o.customer !== undefined) {
    if (typeof o.customer !== "string" || !o.customer.trim() || o.customer.length > 200) return { ok: false, error: "customer must be 1-200 characters" };
    patch.customer = o.customer.trim();
  }
  if (o.status !== undefined) {
    if (typeof o.status !== "string" || !STATUSES.includes(o.status)) return { ok: false, error: "invalid status" };
    patch.status = o.status;
  }
  if (o.health !== undefined) {
    if (typeof o.health !== "string" || !HEALTHS.includes(o.health)) return { ok: false, error: "invalid health" };
    patch.health = o.health;
  }
  if (o.progress !== undefined) {
    if (!Number.isInteger(o.progress) || (o.progress as number) < 0 || (o.progress as number) > 100) return { ok: false, error: "progress must be an integer 0-100" };
    patch.progress = o.progress as number;
  }
  if (Object.keys(patch).length === 0) return { ok: false, error: "No updatable fields supplied" };
  return { ok: true, patch };
}

export async function updateProject(db: Db, user: User, id: number, patch: ProjectPatch): Promise<Project> {
  const cols = Object.keys(patch) as (keyof ProjectPatch)[];
  const sets = cols.map((c, i) => `${c} = $${i + 1}`);
  await db.query(`UPDATE projects SET ${sets.join(", ")}, updated_at = now() WHERE id = $${cols.length + 1}`, [
    ...cols.map((c) => patch[c]),
    id,
  ]);
  await audit(db, user.id, "update", "project", toCode(id), JSON.stringify(patch));
  return (await getProject(db, id))!;
}

export async function archiveProject(db: Db, user: User, id: number) {
  await db.query(`UPDATE projects SET archived_at = now(), updated_at = now() WHERE id = $1`, [id]);
  await audit(db, user.id, "archive", "project", toCode(id));
}

export async function listMembers(db: Db, id: number) {
  const { rows } = await db.query<{ user_id: number; email: string; display_name: string; member_role: string }>(
    `SELECT pm.user_id, u.email, u.display_name, pm.member_role FROM project_memberships pm JOIN users u ON u.id = pm.user_id WHERE pm.project_id = $1 ORDER BY u.display_name`,
    [id],
  );
  return rows.map((r) => ({ userId: r.user_id, email: r.email, displayName: r.display_name, memberRole: r.member_role }));
}

export async function setMember(db: Db, actor: User, projectId: number, userId: number, role: MemberRole) {
  await db.query(`DELETE FROM project_memberships WHERE project_id = $1 AND user_id = $2`, [projectId, userId]);
  await db.query(`INSERT INTO project_memberships (project_id, user_id, member_role) VALUES ($1,$2,$3)`, [projectId, userId, role]);
  await audit(db, actor.id, "set-member", "project", toCode(projectId), `${userId}:${role}`);
}

export async function removeMember(db: Db, actor: User, projectId: number, userId: number) {
  await db.query(`DELETE FROM project_memberships WHERE project_id = $1 AND user_id = $2`, [projectId, userId]);
  await audit(db, actor.id, "remove-member", "project", toCode(projectId), String(userId));
}
