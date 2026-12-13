import type { Application, Request, RequestHandler, Response } from "express";
import type { Db } from "./db.js";
import { audit, getProject, toCode } from "./projects.js";
import { KINDS, milestonesFor, registerItems } from "./registers.js";

type Wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => RequestHandler;
type WithProject = (need: "read" | "write", fn: (req: Request, res: Response, id: number) => Promise<unknown>) => RequestHandler;

export const AI_KINDS = ["status", "risks", "issues", "actions", "milestones"] as const;
export type AiKind = (typeof AI_KINDS)[number];

export interface AiRecord { code: string; title: string; status: string; owner: string; priority: string | null; date: string | null; overdue?: boolean; closed?: boolean }
export interface AiContext {
  kind: AiKind;
  project: { code: string; name: string; status: string; health: string; progress: number };
  risks: AiRecord[]; issues: AiRecord[]; actions: AiRecord[]; milestones: AiRecord[];
}
export interface Paragraph { text: string; sources: string[] }
export interface AiOutput { title: string; paragraphs: Paragraph[]; missing: string[] }

// Boundary for any summarizer. An external provider may only be added here after enterprise approval.
export interface AiProvider { id: string; external: boolean; generate(ctx: AiContext): Promise<AiOutput> }

export interface AiConfig { enabled: boolean; provider: AiProvider | null; reason: string }
export const AI_DISABLED: AiConfig = { enabled: false, provider: null, reason: "AI is disabled until an approved provider is configured." };

const open = (r: AiRecord) => !r.closed;
const list = (rs: AiRecord[]) => rs.map((r) => r.code);
const describe = (r: AiRecord) => `${r.code} "${r.title}" (${r.status}${r.priority ? `, ${r.priority}` : ""}${r.owner ? `, owner ${r.owner}` : ""}${r.date ? `, ${r.date}` : ""})`;

function missingFor(label: string, rs: AiRecord[], opts: { owner?: boolean; date?: boolean }) {
  const out: string[] = [];
  if (rs.length === 0) return [`No ${label} are recorded, so nothing can be summarized.`];
  if (opts.owner) { const m = rs.filter((r) => open(r) && !r.owner); if (m.length) out.push(`Open ${label} with no owner: ${list(m).join(", ")}.`); }
  if (opts.date) { const m = rs.filter((r) => open(r) && !r.date); if (m.length) out.push(`Open ${label} with no date: ${list(m).join(", ")}.`); }
  return out;
}

// Deterministic, rule-based drafts built only from the supplied records. No network calls and no model.
export const localRulesProvider: AiProvider = {
  id: "local-rules", external: false,
  async generate(ctx) {
    const section = (label: string, rs: AiRecord[], opts: { owner?: boolean; date?: boolean }) => {
      const o = rs.filter(open);
      const paragraphs: Paragraph[] = [];
      if (rs.length) {
        paragraphs.push({ text: `${rs.length} ${label} recorded; ${o.length} open.`, sources: list(rs) });
        const od = o.filter((r) => r.overdue || (r.date && r.date < new Date().toISOString().slice(0, 10)));
        if (od.length) paragraphs.push({ text: `Past their date: ${od.map(describe).join("; ")}.`, sources: list(od) });
        const hi = o.filter((r) => r.priority && /^(high|critical)/i.test(r.priority));
        if (hi.length) paragraphs.push({ text: `High priority: ${hi.map(describe).join("; ")}.`, sources: list(hi) });
      }
      return { paragraphs, missing: missingFor(label, rs, opts) };
    };
    const sets: Record<string, [string, AiRecord[], { owner?: boolean; date?: boolean }]> = {
      risks: ["risks", ctx.risks, { owner: true }], issues: ["issues", ctx.issues, { owner: true }],
      actions: ["action items", ctx.actions, { owner: true, date: true }], milestones: ["milestones", ctx.milestones, { date: true }],
    };
    const keys = ctx.kind === "status" ? Object.keys(sets) : [ctx.kind];
    const paragraphs: Paragraph[] = [];
    const missing: string[] = [];
    if (ctx.kind === "status") {
      paragraphs.push({ text: `${ctx.project.name}: status ${ctx.project.status}, health ${ctx.project.health}, progress ${ctx.project.progress}%.`, sources: [ctx.project.code] });
    }
    for (const k of keys) {
      const s = section(...sets[k]);
      paragraphs.push(...s.paragraphs);
      missing.push(...s.missing);
    }
    return { title: `${ctx.kind === "status" ? "Status" : ctx.kind[0].toUpperCase() + ctx.kind.slice(1)} summary draft for ${ctx.project.code}`, paragraphs, missing };
  },
};

export function loadAiConfig(env: Record<string, string | undefined>): AiConfig {
  if (env.AI_ENABLED !== "true") return AI_DISABLED;
  const name = (env.AI_PROVIDER ?? "").trim();
  if (name === localRulesProvider.id) return { enabled: true, provider: localRulesProvider, reason: "" };
  return { enabled: false, provider: null, reason: `AI provider "${name}" is not an approved, implemented provider; AI stays disabled.` };
}

interface DraftRow { draft_no: number; kind: string; provider: string; content: string; missing: string; status: string; review_note: string; edited: boolean; created_at: Date; reviewed_at: Date | null; requester: string; reviewer: string | null }
const toDraft = (r: DraftRow) => ({
  no: r.draft_no, code: `AI-${String(r.draft_no).padStart(3, "0")}`, kind: r.kind, provider: r.provider, status: r.status,
  ...(JSON.parse(r.content) as { title: string; paragraphs: Paragraph[] }), missing: JSON.parse(r.missing) as string[],
  reviewNote: r.review_note, humanEdited: r.edited, requestedBy: r.requester, reviewedBy: r.reviewer,
  createdAt: new Date(r.created_at).toISOString(), reviewedAt: r.reviewed_at ? new Date(r.reviewed_at).toISOString() : null,
  notice: r.status === "Approved" ? "Approved by a person; verify against current records before use." : "AI-generated draft. Not approved; do not publish.",
});

const toRec = (kind: string) => {
  const closed = KINDS.find((k) => k.key === kind)?.closed ?? [];
  return (i: { code: string; title: string; status: string; owner: string; priority: string | null; severity: string | null; date: string | null; overdue: boolean }): AiRecord =>
    ({ code: i.code, title: i.title, status: i.status, owner: i.owner, priority: i.priority ?? i.severity, date: i.date, overdue: i.overdue, closed: closed.includes(i.status) });
};

export function registerAi(app: Application, db: Db, ai: AiConfig, withProject: WithProject, wrap: Wrap) {
  app.get("/api/ai/status", (_req, res) => res.json({ enabled: ai.enabled, provider: ai.provider?.id ?? null, external: ai.provider?.external ?? false, reason: ai.reason, kinds: AI_KINDS }));

  const SELECT = `SELECT d.draft_no, d.kind, d.provider, d.content, d.missing, d.status, d.review_note, d.edited, d.created_at, d.reviewed_at, u.display_name AS requester, r.display_name AS reviewer
    FROM ai_drafts d JOIN users u ON u.id = d.requested_by LEFT JOIN users r ON r.id = d.reviewed_by WHERE d.project_id = $1`;
  const one = async (id: number, no: number) => (await db.query<DraftRow>(`${SELECT} AND d.draft_no = $2`, [id, no])).rows[0];
  const base = "/api/projects/:id/ai/drafts";

  app.get(base, withProject("read", async (_req, res, id) => {
    res.json((await db.query<DraftRow>(`${SELECT} ORDER BY d.draft_no DESC`, [id])).rows.map(toDraft));
  }));

  app.get(`${base}/:no`, withProject("read", async (req, res, id) => {
    const row = await one(id, Number(req.params.no));
    if (!row) return res.status(404).json({ error: "Draft not found" });
    res.json(toDraft(row));
  }));

  app.post(base, withProject("write", async (req, res, id) => {
    if (!ai.enabled || !ai.provider) return res.status(503).json({ error: ai.reason || "AI is disabled" });
    const kind = req.body?.kind as AiKind;
    if (!AI_KINDS.includes(kind)) return res.status(400).json({ error: `kind must be one of ${AI_KINDS.join(", ")}` });
    const p = await getProject(db, id);
    if (!p) return res.status(404).json({ error: "Project not found" });
    const ms = await milestonesFor(db, id);
    const ctx: AiContext = {
      kind,
      project: { code: toCode(id), name: p.name, status: p.status, health: p.health, progress: p.progress },
      risks: (await registerItems(db, id, "risk")).map(toRec("risk")), issues: (await registerItems(db, id, "issue")).map(toRec("issue")),
      actions: (await registerItems(db, id, "action")).map(toRec("action")),
      milestones: ms.map((m) => ({ code: m.id, title: m.name, status: m.status, owner: m.owner, priority: null, date: m.forecast, overdue: m.overdue, closed: m.percent === 100 })),
    };
    let out: AiOutput;
    try { out = await ai.provider.generate(ctx); } catch { return res.status(502).json({ error: "The AI provider failed; no draft was created." }); }
    // Guard against fabricated sources: every cited code must be in the supplied records.
    const known = new Set([ctx.project.code, ...[...ctx.risks, ...ctx.issues, ...ctx.actions, ...ctx.milestones].map((r) => r.code)]);
    out.paragraphs = out.paragraphs.filter((x) => x.sources.length > 0 && x.sources.every((s) => known.has(s)));
    const max = await db.query<{ m: number | null }>(`SELECT MAX(draft_no) AS m FROM ai_drafts WHERE project_id = $1`, [id]);
    const no = (max.rows[0].m ?? 0) + 1;
    await db.query(`INSERT INTO ai_drafts (project_id, draft_no, kind, provider, content, missing, status, requested_by) VALUES ($1,$2,$3,$4,$5,$6,'Draft',$7)`, [
      id, no, kind, ai.provider.id, JSON.stringify({ title: out.title, paragraphs: out.paragraphs }), JSON.stringify(out.missing), req.user!.id,
    ]);
    await audit(db, req.user!.id, "ai-generate", "project", toCode(id), `AI-${no} ${kind} via ${ai.provider.id}`);
    res.status(201).json(toDraft((await one(id, no))!));
  }));

  app.post(`${base}/:no/review`, withProject("write", async (req, res, id) => {
    const no = Number(req.params.no);
    const row = await one(id, no);
    if (!row) return res.status(404).json({ error: "Draft not found" });
    if (row.status !== "Draft") return res.status(409).json({ error: `Draft is already ${row.status}` });
    const decision = req.body?.decision;
    if (decision !== "approve" && decision !== "reject") return res.status(400).json({ error: "decision must be approve or reject" });
    const note = typeof req.body?.note === "string" ? req.body.note.trim().slice(0, 1000) : "";
    if (decision === "reject" && !note) return res.status(400).json({ error: "A note is required when rejecting" });
    let content = row.content;
    let edited = false;
    if (decision === "approve" && Array.isArray(req.body?.paragraphs)) {
      const cur = JSON.parse(row.content) as { title: string; paragraphs: Paragraph[] };
      const ps = req.body.paragraphs as unknown[];
      if (ps.length > 100 || ps.some((x) => typeof x !== "string" || x.length > 2000)) return res.status(400).json({ error: "paragraphs must be up to 100 strings of at most 2000 characters" });
      const texts = ps as string[];
      // Edits change wording only; the source references of the original draft are kept.
      const merged = texts.map((t, i) => ({ text: t, sources: cur.paragraphs[i]?.sources ?? [] })).filter((x) => x.text.trim());
      edited = JSON.stringify(merged.map((m) => m.text)) !== JSON.stringify(cur.paragraphs.map((m) => m.text));
      content = JSON.stringify({ title: cur.title, paragraphs: merged });
    }
    await db.query(`UPDATE ai_drafts SET status = $1, review_note = $2, content = $3, edited = $4, reviewed_by = $5, reviewed_at = now() WHERE project_id = $6 AND draft_no = $7`, [
      decision === "approve" ? "Approved" : "Rejected", note, content, edited, req.user!.id, id, no,
    ]);
    await audit(db, req.user!.id, `ai-${decision}`, "project", toCode(id), `AI-${no}${edited ? " (edited)" : ""}`);
    res.json(toDraft((await one(id, no))!));
  }));
}
