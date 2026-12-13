import { sanitizeRich } from "./sanitize.js";
import type { Db } from "./db.js";
import { audit, toCode } from "./projects.js";
import type { User } from "./users.js";

export const SECTIONS = {
  initiation: ["intake", "sir_intake", "charter", "kickoff", "initial_risks"],
  planning: ["scope", "wbs", "schedule_planning", "resource_planning", "risk_plan", "comms_plan", "quality", "change_plan"],
} as const;
export const SECTION_KEYS: string[] = [...SECTIONS.initiation, ...SECTIONS.planning];

export const DEFAULT_TEMPLATES: Record<string, string> = {
  charter:
    "<h2>Project Purpose</h2><p></p><h2>Objectives</h2><ul><li></li></ul><h2>Scope</h2><p></p><h2>Key Deliverables</h2><ul><li></li></ul><h2>Assumptions and Constraints</h2><p></p><h2>Success Criteria</h2><p></p>",
  kickoff:
    "<h2>Agenda</h2><ol><li>Introductions</li><li>Project overview</li><li>Roles and responsibilities</li><li>Schedule and milestones</li><li>Communication plan</li><li>Questions</li></ol><h2>Attendees</h2><p></p><h2>Notes</h2><p></p>",
};

export interface Section {
  key: string;
  content: string;
  enabled: boolean;
  version: number;
  updatedAt: string | null;
}

export async function getSections(db: Db, projectId: number): Promise<Section[]> {
  const { rows } = await db.query<{ section_key: string; content: string; enabled: boolean; version: number; updated_at: Date | null }>(
    `SELECT section_key, content, enabled, version, updated_at FROM project_sections WHERE project_id = $1`,
    [projectId],
  );
  const by = new Map(rows.map((r) => [r.section_key, r]));
  return SECTION_KEYS.map((key) => {
    const r = by.get(key);
    return {
      key,
      content: r?.content ?? "",
      enabled: r?.enabled ?? true,
      version: r?.version ?? 0,
      updatedAt: r?.updated_at ? new Date(r.updated_at).toISOString() : null,
    };
  });
}

export type SaveResult = { ok: true; section: Section } | { ok: false; conflict: true; section: Section };

export async function saveSection(
  db: Db,
  user: User,
  projectId: number,
  key: string,
  input: { content?: string; enabled?: boolean; version?: number },
): Promise<SaveResult> {
  const current = (await getSections(db, projectId)).find((s) => s.key === key)!;
  if (input.version !== undefined && input.version !== current.version) {
    return { ok: false, conflict: true, section: current };
  }
  const content = input.content !== undefined ? sanitizeRich(input.content) : current.content;
  const enabled = input.enabled ?? current.enabled;
  if (current.version === 0) {
    await db.query(
      `INSERT INTO project_sections (project_id, section_key, content, enabled, version, updated_by, updated_at) VALUES ($1,$2,$3,$4,1,$5,now())`,
      [projectId, key, content, enabled, user.id],
    );
  } else {
    const upd = await db.query(
      `UPDATE project_sections SET content = $1, enabled = $2, version = version + 1, updated_by = $3, updated_at = now()
       WHERE project_id = $4 AND section_key = $5 AND version = $6 RETURNING version`,
      [content, enabled, user.id, projectId, key, current.version],
    );
    if (!upd.rows[0]) return { ok: false, conflict: true, section: (await getSections(db, projectId)).find((s) => s.key === key)! };
  }
  await audit(db, user.id, "save-section", "project", toCode(projectId), key);
  return { ok: true, section: (await getSections(db, projectId)).find((s) => s.key === key)! };
}

export async function getTemplates(db: Db): Promise<Record<string, string>> {
  const { rows } = await db.query<{ section_key: string; content: string }>(`SELECT section_key, content FROM section_templates`);
  const out = { ...DEFAULT_TEMPLATES };
  for (const r of rows) out[r.section_key] = r.content;
  return out;
}

export async function saveTemplate(db: Db, user: User, key: string, content: string) {
  const clean = sanitizeRich(content);
  const upd = await db.query(`UPDATE section_templates SET content = $1, updated_at = now() WHERE section_key = $2 RETURNING section_key`, [clean, key]);
  if (!upd.rows[0]) await db.query(`INSERT INTO section_templates (section_key, content, updated_at) VALUES ($1,$2,now())`, [key, clean]);
  await audit(db, user.id, "save-template", "template", key);
}
