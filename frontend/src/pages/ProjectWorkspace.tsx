import { Attachments } from "../components/Attachments";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { FormField, PageShell } from "../components/PageShell";
import { RichTextEditor } from "../components/RichTextEditor";
import { api } from "../context/AuthContext";
import { useProjects, type Project } from "../context/ProjectContext";

export type Panel = "info" | "stakeholders" | "authorization" | "baseline";
export interface Tab {
  label: string;
  section?: string;
  panel?: Panel;
  template?: boolean;
  optional?: boolean;
}

interface Section { key: string; content: string; enabled: boolean; version: number }
type SaveState = "idle" | "dirty" | "saving" | "saved" | "conflict" | "error";

const AUTOSAVE_MS = 1500;

function useAccess(projectId: string) {
  const [canWrite, setCanWrite] = useState(false);
  useEffect(() => {
    let live = true;
    api(`/api/projects/${projectId}/access`)
      .then((r) => (r.ok ? r.json() : { access: "none" }))
      .then((b) => live && setCanWrite(b.access === "write"))
      .catch(() => live && setCanWrite(false));
    return () => { live = false; };
  }, [projectId]);
  return canWrite;
}

function SectionEditor({ projectId, tab, canWrite }: { projectId: string; tab: Tab; canWrite: boolean }) {
  const key = tab.section!;
  const [sec, setSec] = useState<Section | null>(null);
  const [html, setHtml] = useState("");
  const [state, setState] = useState<SaveState>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [templates, setTemplates] = useState<Record<string, string>>({});
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const latest = useRef({ html: "", version: 0, enabled: true });

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const r = await api(`/api/projects/${projectId}/sections`);
        const list: Section[] = r.ok ? await r.json() : [];
        const s = list.find((x) => x.key === key) ?? { key, content: "", enabled: true, version: 0 };
        if (!live) return;
        setSec(s);
        setHtml(s.content);
        latest.current = { html: s.content, version: s.version, enabled: s.enabled };
        if (tab.template) {
          const t = await api("/api/templates");
          if (t.ok && live) setTemplates(await t.json());
        }
      } catch {
        if (live) setMessage("Unable to load this section.");
      }
    })();
    return () => { live = false; clearTimeout(timer.current); };
  }, [projectId, key, tab.template]);

  const save = useCallback(async (patch: { content?: string; enabled?: boolean } = {}) => {
    clearTimeout(timer.current);
    setState("saving");
    const body = { content: latest.current.html, enabled: latest.current.enabled, ...patch, version: latest.current.version };
    const r = await api(`/api/projects/${projectId}/sections/${key}`, { method: "PUT", body: JSON.stringify(body) });
    if (r.status === 409) {
      setState("conflict");
      return;
    }
    if (!r.ok) {
      setState("error");
      setMessage((await r.json().catch(() => ({}))).error ?? "Save failed");
      return;
    }
    const s: Section = await r.json();
    latest.current.version = s.version;
    setSec(s);
    setMessage(null);
    setState("saved");
  }, [projectId, key]);

  const onChange = (value: string) => {
    setHtml(value);
    latest.current.html = value;
    setState("dirty");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), AUTOSAVE_MS);
  };

  useEffect(() => {
    if (state !== "dirty") return;
    const guard = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [state]);

  const reload = async () => {
    const r = await api(`/api/projects/${projectId}/sections`);
    const s: Section | undefined = (await r.json()).find((x: Section) => x.key === key);
    if (!s) return;
    setSec(s);
    setHtml(s.content);
    latest.current = { html: s.content, version: s.version, enabled: s.enabled };
    setState("idle");
  };

  if (!sec) return <p>{message ?? "Loading…"}</p>;
  const enabled = sec.enabled;
  const status: Record<SaveState, string> = {
    idle: "", dirty: "Unsaved changes (autosaves shortly)", saving: "Saving…", saved: "All changes saved", conflict: "", error: message ?? "Save failed",
  };

  return (
    <div>
      {tab.optional && (
        <label>
          <input
            type="checkbox"
            checked={enabled}
            disabled={!canWrite}
            onChange={(e) => { latest.current.enabled = e.target.checked; void save({ enabled: e.target.checked }); }}
          />{" "}
          Include this plan section in the project
        </label>
      )}
      {enabled ? (
        <>
          {canWrite && tab.template && templates[key] !== undefined && (
            <button type="button" onClick={() => onChange(templates[key])}>Apply template</button>
          )}
          <RichTextEditor label={tab.label} value={html} onChange={onChange} readOnly={!canWrite} />
          {!canWrite && <p className="notice">You have read-only access to this project.</p>}
          {state === "conflict" ? (
            <p role="alert" className="error">
              This section was changed by someone else. <button type="button" onClick={reload}>Discard my edits and load latest</button>
            </p>
          ) : (
            <small role="status">{status[state]}</small>
          )}
        </>
      ) : (
        <p className="notice">This plan section is turned off for this project.</p>
      )}
    </div>
  );
}

function InfoPanel({ project, canWrite }: { project: Project; canWrite: boolean }) {
  const { update } = useProjects();
  const [f, setF] = useState({
    name: project.name, customer: project.customer, sponsor: project.sponsor ?? "", priority: project.priority ?? "",
    startDate: project.startDate ?? "", targetDate: project.targetDate ?? "", programName: project.programName ?? "", portfolioName: project.portfolioName ?? "",
  });
  const [rich, setRich] = useState({ description: project.description ?? "", justification: project.justification ?? "", objectives: project.objectives ?? "" });
  const [msg, setMsg] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await update(project.id, { ...f, priority: f.priority || null, startDate: f.startDate || null, targetDate: f.targetDate || null, ...rich });
    setMsg(ok ? "Project information saved." : "Could not save; check the values and your access.");
  };

  const text = (k: keyof typeof f, label: string, type = "text") => (
    <FormField label={label} id={`pi-${k}`}>
      <input id={`pi-${k}`} type={type} value={f[k]} onChange={set(k)} disabled={!canWrite} />
    </FormField>
  );
  return (
    <form onSubmit={submit}>
      {text("name", "Project name")}
      {text("customer", "Customer")}
      {text("sponsor", "Sponsor")}
      <FormField label="Priority" id="pi-priority">
        <select id="pi-priority" value={f.priority} onChange={set("priority")} disabled={!canWrite}>
          <option value="">Not set</option>
          {["Low", "Medium", "High", "Critical"].map((p) => <option key={p}>{p}</option>)}
        </select>
      </FormField>
      {text("startDate", "Start date", "date")}
      {text("targetDate", "Target completion date", "date")}
      {text("programName", "Program (free text until the hierarchy is built)")}
      {text("portfolioName", "Portfolio (free text until the hierarchy is built)")}
      <RichTextEditor label="Description" value={rich.description} onChange={(v) => setRich((r) => ({ ...r, description: v }))} readOnly={!canWrite} />
      <RichTextEditor label="Business justification" value={rich.justification} onChange={(v) => setRich((r) => ({ ...r, justification: v }))} readOnly={!canWrite} />
      <RichTextEditor label="Objectives" value={rich.objectives} onChange={(v) => setRich((r) => ({ ...r, objectives: v }))} readOnly={!canWrite} />
      {canWrite && <button type="submit">Save project information</button>}
      {msg && <p role="status">{msg}</p>}
    </form>
  );
}

interface Stakeholder { id: number; name: string; role: string; organization: string | null; email: string | null; influence: string | null }

function StakeholderPanel({ projectId, canWrite }: { projectId: string; canWrite: boolean }) {
  const [rows, setRows] = useState<Stakeholder[]>([]);
  const [form, setForm] = useState({ name: "", role: "", organization: "", email: "", influence: "" });
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await api(`/api/projects/${projectId}/stakeholders`);
    setRows(r.ok ? await r.json() : []);
  }, [projectId]);
  useEffect(() => { void load(); }, [load]);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const body = { ...form, organization: form.organization || null, email: form.email || null, influence: form.influence || null };
    const r = await api(`/api/projects/${projectId}/stakeholders`, { method: "POST", body: JSON.stringify(body) });
    if (!r.ok) return setErr((await r.json().catch(() => ({}))).error ?? "Could not add stakeholder");
    setErr(null);
    setForm({ name: "", role: "", organization: "", email: "", influence: "" });
    await load();
  };
  const remove = async (id: number) => {
    await api(`/api/projects/${projectId}/stakeholders/${id}`, { method: "DELETE" });
    await load();
  };

  return (
    <div>
      <table>
        <thead><tr><th>Name</th><th>Role</th><th>Organization</th><th>Influence</th><th><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={5}>No stakeholders recorded.</td></tr>}
          {rows.map((s) => (
            <tr key={s.id}>
              <td>{s.name}</td><td>{s.role}</td><td>{s.organization ?? ""}</td><td>{s.influence ?? ""}</td>
              <td>{canWrite && <button type="button" onClick={() => remove(s.id)} aria-label={`Remove ${s.name}`}>Remove</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {canWrite && (
        <form onSubmit={add}>
          <h3>Add stakeholder</h3>
          {(["name", "role", "organization", "email"] as const).map((k) => (
            <FormField key={k} label={k[0].toUpperCase() + k.slice(1)} id={`sh-${k}`}>
              <input id={`sh-${k}`} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} required={k === "name" || k === "role"} />
            </FormField>
          ))}
          <FormField label="Influence" id="sh-influence">
            <select id="sh-influence" value={form.influence} onChange={(e) => setForm({ ...form, influence: e.target.value })}>
              <option value="">Not set</option>
              {["Low", "Medium", "High"].map((p) => <option key={p}>{p}</option>)}
            </select>
          </FormField>
          <button type="submit">Add stakeholder</button>
        </form>
      )}
      {err && <p role="alert" className="error">{err}</p>}
    </div>
  );
}

interface AuthState { current: string; history: { id: number; status: string; note: string | null; decidedBy: string; decidedAt: string }[] }

function AuthorizationPanel({ projectId, canWrite }: { projectId: string; canWrite: boolean }) {
  const [data, setData] = useState<AuthState | null>(null);
  const [status, setStatus] = useState("Approved");
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await api(`/api/projects/${projectId}/authorization`);
    if (r.ok) setData(await r.json());
  }, [projectId]);
  useEffect(() => { void load(); }, [load]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const r = await api(`/api/projects/${projectId}/authorization`, { method: "POST", body: JSON.stringify({ status, note: note || null }) });
    if (!r.ok) return setErr((await r.json().catch(() => ({}))).error ?? "Failed");
    setErr(null);
    setNote("");
    setData(await r.json());
  };

  return (
    <div>
      <p>Current status: <strong>{data?.current ?? "Pending"}</strong></p>
      <p className="notice">Decisions are recorded with the user and time. This is a status history, not a legally binding electronic signature.</p>
      {canWrite && (
        <form onSubmit={submit}>
          <FormField label="Decision" id="auth-status">
            <select id="auth-status" value={status} onChange={(e) => setStatus(e.target.value)}>
              {["Pending", "Approved", "Rejected", "Conditionally Approved"].map((s) => <option key={s}>{s}</option>)}
            </select>
          </FormField>
          <FormField label="Note" id="auth-note"><input id="auth-note" value={note} onChange={(e) => setNote(e.target.value)} /></FormField>
          <button type="submit">Record decision</button>
        </form>
      )}
      {err && <p role="alert" className="error">{err}</p>}
      <h3>History</h3>
      <ul>
        {(data?.history ?? []).map((h) => (
          <li key={h.id}>{new Date(h.decidedAt).toLocaleString()} · {h.status} · {h.decidedBy}{h.note ? ` · ${h.note}` : ""}</li>
        ))}
        {data && data.history.length === 0 && <li>No decisions recorded.</li>}
      </ul>
    </div>
  );
}

interface Baseline { id: number; version: number; name: string; description: string | null; approvedBy: string; approvedAt: string }

function BaselinePanel({ projectId, canWrite }: { projectId: string; canWrite: boolean }) {
  const [rows, setRows] = useState<Baseline[]>([]);
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await api(`/api/projects/${projectId}/baselines`);
    setRows(r.ok ? await r.json() : []);
  }, [projectId]);
  useEffect(() => { void load(); }, [load]);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const r = await api(`/api/projects/${projectId}/baselines`, { method: "POST", body: JSON.stringify({ name }) });
    if (!r.ok) return setErr((await r.json().catch(() => ({}))).error ?? "Failed");
    setErr(null);
    setName("");
    setRows(await r.json());
  };

  return (
    <div>
      <p className="notice">
        A baseline is an immutable snapshot of the project information and plan narrative at the time it is created. Schedule and cost data will be included once those modules exist.
      </p>
      <ul>
        {rows.map((b) => <li key={b.id}>v{b.version} · {b.name} · {b.approvedBy} · {new Date(b.approvedAt).toLocaleString()}</li>)}
        {rows.length === 0 && <li>No baselines created.</li>}
      </ul>
      {canWrite && (
        <form onSubmit={create}>
          <FormField label="New baseline name" id="bl-name"><input id="bl-name" value={name} onChange={(e) => setName(e.target.value)} required /></FormField>
          <button type="submit">Create baseline</button>
        </form>
      )}
      {err && <p role="alert" className="error">{err}</p>}
    </div>
  );
}

export function ProjectWorkspace({ title, tabs }: { title: string; tabs: Tab[] }) {
  const { selected } = useProjects();
  const [idx, setIdx] = useState(0);
  const canWrite = useAccess(selected?.id ?? "");
  if (!selected) return <PageShell title={title}><p>Select a project to continue.</p></PageShell>;
  const tab = tabs[idx];
  const pid = selected.id;
  return (
    <PageShell title={title}>
      <p>Project: {pid} · {selected.name}</p>
      <div role="tablist" aria-label={`${title} sections`} className="toolbar">
        {tabs.map((t, i) => (
          <button key={t.label} role="tab" type="button" aria-selected={i === idx} onClick={() => setIdx(i)}>{t.label}</button>
        ))}
      </div>
      <section role="tabpanel" aria-label={tab.label} key={`${pid}-${tab.label}`}>
        <h2>{tab.label}</h2>
        {tab.section && <SectionEditor projectId={pid} tab={tab} canWrite={canWrite} />}
        {tab.panel === "info" && <InfoPanel project={selected} canWrite={canWrite} />}
        {tab.panel === "stakeholders" && <StakeholderPanel projectId={pid} canWrite={canWrite} />}
        {tab.panel === "authorization" && <AuthorizationPanel projectId={pid} canWrite={canWrite} />}
        {tab.panel === "baseline" && <BaselinePanel projectId={pid} canWrite={canWrite} />}
        <Attachments key={`${pid}-${tab.label}`} section={`${title}:${tab.label}`.toLowerCase().replace(/[^a-z0-9]+/g, "_")} label={`${tab.label} files`} />
      </section>
    </PageShell>
  );
}

export const INITIATION_TABS: Tab[] = [
  { label: "Project Intake", section: "intake" },
  { label: "SIR Intake", section: "sir_intake" },
  { label: "Charter", section: "charter", template: true },
  { label: "Project Information", panel: "info" },
  { label: "Stakeholders", panel: "stakeholders" },
  { label: "Kickoff", section: "kickoff", template: true },
  { label: "Initial Risks", section: "initial_risks" },
  { label: "Authorization", panel: "authorization" },
];

export const PLANNING_TABS: Tab[] = [
  { label: "Scope", section: "scope" },
  { label: "WBS", section: "wbs" },
  { label: "Schedule Planning", section: "schedule_planning" },
  { label: "Resource Planning", section: "resource_planning", optional: true },
  { label: "Risk Management Plan", section: "risk_plan", optional: true },
  { label: "Communications Plan", section: "comms_plan", optional: true },
  { label: "Quality Management", section: "quality", optional: true },
  { label: "Change Management Plan", section: "change_plan", optional: true },
  { label: "Project Baseline", panel: "baseline" },
];
