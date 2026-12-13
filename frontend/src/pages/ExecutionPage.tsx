import { Attachments } from "../components/Attachments";
import { useCallback, useEffect, useMemo, useState } from "react";
import { FormField, PageShell } from "../components/PageShell";
import { RichTextEditor } from "../components/RichTextEditor";
import { api } from "../context/AuthContext";
import { useProjects } from "../context/ProjectContext";

interface FieldDef { key: string; label: string; type: "text" | "rich" | "date" | "int" | "enum"; max?: number; min?: number; required?: boolean; default?: string | number; options?: string[] }
interface KindDef {
  key: string; label: string; plural: string; statuses: string[]; priorityLabel: string | null; priorities: string[];
  descriptionLabel: string; dateLabel: string | null; dateRequired?: boolean; fields: FieldDef[];
}
type Fields = Record<string, string | number | null>;
interface Item {
  no: number; code: string; kind: string; title: string; description: string; owner: string; status: string; priority: string | null; date: string | null;
  fields: Fields; severity: string | null; overdue: boolean; archived: boolean; latestComment?: string; commentCount?: number;
}
interface Detail {
  item: Item;
  comments: { id: number; body: string; author: string; at: string }[];
  history: { field: string; oldValue: string | null; newValue: string | null; actor: string; at: string }[];
  linked: { kind: string; code: string; title: string; status: string }[];
}
interface Milestone { id: string; taskNo: number; name: string; owner: string; baseline: string | null; forecast: string | null; actual: string | null; status: string; variance: number | null; overdue: boolean }

const TABS = [
  { label: "Overview" }, { label: "Risks", kind: "risk" }, { label: "Issues", kind: "issue" }, { label: "Action Items", kind: "action" },
  { label: "Milestones" }, { label: "Change Requests", kind: "change_request" }, { label: "Decisions", kind: "decision" }, { label: "Meeting Notes", kind: "meeting_note" },
];

async function problem(r: Response) {
  const j = await r.json().catch(() => ({}));
  return (j as { error?: string }).error ?? "Request failed";
}

function Overview({ pid }: { pid: string }) {
  const [data, setData] = useState<Record<string, Record<string, number | string>> | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    api(`/api/projects/${pid}/registers/overview`).then(async (r) => (r.ok ? setData(await r.json()) : setErr(true))).catch(() => setErr(true));
  }, [pid]);
  if (err) return <p role="alert" className="error">Unable to load the overview.</p>;
  if (!data) return <p>Loading…</p>;
  return (
    <section aria-label="Execution overview">
      <p>Counts come from the shared registers and the project schedule. Archived items are excluded.</p>
      <div className="kanban">
        {Object.entries(data).map(([k, v]) => (
          <div key={k} className="card" role="group" aria-label={String(v.label)}>
            <h2>{v.label}</h2>
            <ul>
              {Object.entries(v).filter(([f]) => f !== "label").map(([f, n]) => <li key={f}>{f.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase())}: {n}</li>)}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

function Milestones({ pid }: { pid: string }) {
  const [items, setItems] = useState<Milestone[] | null>(null);
  useEffect(() => {
    api(`/api/projects/${pid}/registers/milestones`).then(async (r) => setItems(r.ok ? (await r.json()).items : [])).catch(() => setItems([]));
  }, [pid]);
  if (!items) return <p>Loading…</p>;
  return (
    <section aria-label="Milestone register">
      <p className="notice" role="note">Milestones are the milestone tasks of the Project Schedule (one shared record). Edit dates, owners and status there.</p>
      <table className="grid" aria-label="Milestone register table">
        <thead><tr><th>ID</th><th>Name</th><th>Owner</th><th>Baseline</th><th>Forecast</th><th>Actual</th><th>Status</th><th>Var (d)</th></tr></thead>
        <tbody>
          {items.length === 0 && <tr><td colSpan={8}>No milestones. Mark a schedule task as a milestone.</td></tr>}
          {items.map((m) => (
            <tr key={m.id} className={m.overdue ? "critical" : undefined}>
              <td>{m.id}</td><td>{m.name}</td><td>{m.owner}</td><td>{m.baseline ?? ""}</td><td>{m.forecast ?? ""}</td><td>{m.actual ?? ""}</td>
              <td>{m.overdue ? `${m.status} (overdue)` : m.status}</td><td>{m.variance ?? ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

interface Draft { title: string; description: string; owner: string; status: string; priority: string; date: string; fields: Record<string, string> }

const toDraft = (def: KindDef, i: Item | null): Draft => ({
  title: i?.title ?? "", description: i?.description ?? "", owner: i?.owner ?? "", status: i?.status ?? def.statuses[0],
  priority: i?.priority ?? (def.priorityLabel ? "Medium" : ""), date: i?.date ?? "",
  fields: Object.fromEntries(def.fields.map((f) => [f.key, String(i?.fields[f.key] ?? (i ? "" : f.default ?? ""))])),
});

function ItemForm({ def, pid, canWrite, detail, onSaved, onClose }: { def: KindDef; pid: string; canWrite: boolean; detail: Detail | null; onSaved: () => void; onClose: () => void }) {
  const item = detail?.item ?? null;
  const [d, setD] = useState<Draft>(() => toDraft(def, item));
  const [dirty, setDirty] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [promo, setPromo] = useState({ kind: "action", title: "", owner: "", date: "" });
  const [msg, setMsg] = useState<string | null>(null);
  const ro = !canWrite || !!item?.archived;
  const set = (p: Partial<Draft>) => { setD((x) => ({ ...x, ...p })); setDirty(true); };
  const setField = (k: string, v: string) => { setD((x) => ({ ...x, fields: { ...x.fields, [k]: v } })); setDirty(true); };
  const url = `/api/projects/${pid}/registers/${def.key}`;

  const save = async () => {
    setErr(null);
    const fields: Record<string, string | number | null> = {};
    for (const f of def.fields) {
      const v = d.fields[f.key];
      fields[f.key] = f.type === "int" ? (v === "" ? null : Number(v)) : v;
    }
    const body = { title: d.title, description: d.description, owner: d.owner, status: d.status, date: d.date || null, ...(def.priorityLabel ? { priority: d.priority } : {}), fields };
    const r = await api(item ? `${url}/${item.no}` : url, { method: item ? "PATCH" : "POST", body: JSON.stringify(body) });
    if (!r.ok) { setErr(await problem(r)); return; }
    setDirty(false);
    onSaved();
  };

  const act = async (path: string, body?: object) => {
    const r = await api(`${url}/${item!.no}/${path}`, { method: "POST", body: body ? JSON.stringify(body) : undefined });
    if (!r.ok) { setErr(await problem(r)); return false; }
    setErr(null);
    return true;
  };

  const close = () => { if (!dirty || window.confirm("Discard unsaved changes?")) onClose(); };

  return (
    <section aria-label={item ? `Edit ${item.code}` : `New ${def.label}`} className="health">
      <h2>{item ? `${item.code}${item.archived ? " (archived)" : ""}` : `New ${def.label.toLowerCase()}`}</h2>
      {err && <p role="alert" className="error">{err}</p>}
      {msg && <p role="status">{msg}</p>}
      <FormField label="Title" id="reg-title"><input id="reg-title" value={d.title} disabled={ro} maxLength={200} onChange={(e) => set({ title: e.target.value })} /></FormField>
      <FormField label="Owner" id="reg-owner"><input id="reg-owner" value={d.owner} disabled={ro} maxLength={200} onChange={(e) => set({ owner: e.target.value })} /></FormField>
      <FormField label="Status" id="reg-status">
        <select id="reg-status" value={d.status} disabled={ro} onChange={(e) => set({ status: e.target.value })}>{def.statuses.map((s) => <option key={s}>{s}</option>)}</select>
      </FormField>
      {def.priorityLabel && (
        <FormField label={def.priorityLabel} id="reg-priority">
          <select id="reg-priority" value={d.priority} disabled={ro} onChange={(e) => set({ priority: e.target.value })}>{def.priorities.map((s) => <option key={s}>{s}</option>)}</select>
        </FormField>
      )}
      {def.dateLabel && <FormField label={def.dateLabel} id="reg-date"><input id="reg-date" type="date" value={d.date} disabled={ro} onChange={(e) => set({ date: e.target.value })} /></FormField>}
      {def.fields.filter((f) => f.type !== "rich").map((f) => (
        <FormField key={f.key} label={f.label} id={`reg-f-${f.key}`}>
          <input id={`reg-f-${f.key}`} type={f.type === "date" ? "date" : f.type === "int" ? "number" : "text"} value={d.fields[f.key]} disabled={ro} min={f.min} max={f.type === "int" ? f.max : undefined} onChange={(e) => setField(f.key, e.target.value)} />
        </FormField>
      ))}
      {item?.severity && <p>Severity (probability × impact): <strong>{item.severity}</strong></p>}
      <RichTextEditor label={def.descriptionLabel} value={d.description} onChange={(v) => set({ description: v })} readOnly={ro} />
      {def.fields.filter((f) => f.type === "rich").map((f) => (
        <RichTextEditor key={f.key} label={f.label} value={d.fields[f.key]} onChange={(v) => setField(f.key, v)} readOnly={ro} />
      ))}
      <div className="toolbar">
        {!ro && <button onClick={save}>{item ? "Save changes" : `Create ${def.label.toLowerCase()}`}</button>}
        {item && canWrite && !item.archived && <button onClick={async () => { if (window.confirm(`Archive ${item.code}?`) && (await act("archive"))) onSaved(); }}>Archive</button>}
        {item?.archived && canWrite && <button onClick={async () => { if (await act("restore")) onSaved(); }}>Restore</button>}
        <button onClick={close}>Close</button>
        {dirty && <span role="status">Unsaved changes</span>}
      </div>

      {item && def.key === "meeting_note" && canWrite && !item.archived && (
        <fieldset>
          <legend>Create from this note</legend>
          <select aria-label="Create kind" value={promo.kind} onChange={(e) => setPromo({ ...promo, kind: e.target.value })}><option value="action">Action item</option><option value="decision">Decision</option></select>{" "}
          <input aria-label="Title for new item" placeholder="Title" value={promo.title} onChange={(e) => setPromo({ ...promo, title: e.target.value })} />{" "}
          <input aria-label="Owner for new item" placeholder="Owner" value={promo.owner} onChange={(e) => setPromo({ ...promo, owner: e.target.value })} />{" "}
          <input aria-label="Date for new item" type="date" value={promo.date} onChange={(e) => setPromo({ ...promo, date: e.target.value })} />{" "}
          <button disabled={!promo.title.trim()} onClick={async () => {
            if (await act("promote", { kind: promo.kind, title: promo.title, owner: promo.owner, date: promo.date || undefined })) { setMsg("Created and linked."); setPromo({ ...promo, title: "" }); onSaved(); }
          }}>Create</button>
        </fieldset>
      )}
      {detail && detail.linked.length > 0 && (
        <section aria-label="Linked items"><h3>Created from this note</h3><ul>{detail.linked.map((l) => <li key={l.code}>{l.code} {l.title} ({l.status})</li>)}</ul></section>
      )}

      {detail && (
        <>
          <section aria-label="Comments">
            <h3>Comments</h3>
            <ul>{detail.comments.map((c) => <li key={c.id}><strong>{c.author}</strong> {c.at.slice(0, 16).replace("T", " ")}: {c.body}</li>)}</ul>
            {canWrite && (
              <div>
                <input aria-label="New comment" value={comment} maxLength={2000} onChange={(e) => setComment(e.target.value)} />{" "}
                <button disabled={!comment.trim()} onClick={async () => { if (await act("comments", { body: comment })) { setComment(""); onSaved(); } }}>Add comment</button>
              </div>
            )}
          </section>
          <section aria-label="Change history">
            <h3>Change history</h3>
            {detail.history.length === 0 ? <p>No changes yet.</p> : (
              <ul>{detail.history.map((h, i) => <li key={i}>{h.at.slice(0, 16).replace("T", " ")} {h.actor}: {h.field} {h.oldValue ?? "—"} → {h.newValue ?? "—"}</li>)}</ul>
            )}
          </section>
        </>
      )}
    </section>
  );
}

function Register({ def, pid, canWrite }: { def: KindDef; pid: string; canWrite: boolean }) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [total, setTotal] = useState(0);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [archived, setArchived] = useState(false);
  const [overdue, setOverdue] = useState(false);
  const [sort, setSort] = useState("no");
  const [dir, setDir] = useState("asc");
  const [open, setOpen] = useState<"new" | number | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const url = `/api/projects/${pid}/registers/${def.key}`;
  const query = useMemo(() => {
    const p = new URLSearchParams({ sort, dir });
    if (q.trim()) p.set("q", q.trim());
    if (status) p.set("status", status);
    if (archived) p.set("archived", "1");
    if (overdue) p.set("overdue", "1");
    return p.toString();
  }, [q, status, archived, overdue, sort, dir]);

  const load = useCallback(async () => {
    try {
      const r = await api(`${url}?${query}`);
      if (!r.ok) { setErr(await problem(r)); return; }
      const j = await r.json();
      setItems(j.items);
      setTotal(j.total);
      setErr(null);
    } catch { setErr("Unable to load this register."); }
  }, [url, query]);
  useEffect(() => { load(); }, [load]);

  const loadDetail = useCallback(async (no: number) => {
    const r = await api(`${url}/${no}`);
    if (r.ok) setDetail(await r.json());
  }, [url]);
  useEffect(() => { setDetail(null); if (typeof open === "number") loadDetail(open); }, [open, loadDetail]);

  const exportCsv = async () => {
    const r = await api(`${url}/export.csv?${query}`);
    if (!r.ok) { setErr("Export failed"); return; }
    const href = URL.createObjectURL(await r.blob());
    const a = document.createElement("a");
    a.href = href;
    a.download = `${pid}-${def.key}.csv`;
    a.click();
    URL.revokeObjectURL(href);
  };

  const sorts = [["no", "Number"], ["title", "Title"], ["owner", "Owner"], ["status", "Status"], ...(def.priorityLabel ? [["priority", def.priorityLabel]] : []), ...(def.dateLabel ? [["date", def.dateLabel]] : []), ...(def.key === "risk" ? [["severity", "Severity"]] : [])];

  return (
    <section aria-label={`${def.plural} register`}>
      <div className="toolbar" role="toolbar" aria-label={`${def.plural} tools`}>
        {canWrite && <button onClick={() => setOpen("new")}>New {def.label.toLowerCase()}</button>}
        <label>Search <input aria-label={`Search ${def.plural}`} value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <label>Status <select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option>{def.statuses.map((s) => <option key={s}>{s}</option>)}</select></label>
        <label>Sort <select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value)}>{sorts.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <button onClick={() => setDir(dir === "asc" ? "desc" : "asc")} aria-label="Toggle sort direction">{dir === "asc" ? "↑ Ascending" : "↓ Descending"}</button>
        <label><input type="checkbox" checked={overdue} onChange={(e) => setOverdue(e.target.checked)} /> Overdue only</label>
        <label><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Show archived</label>
        <button onClick={exportCsv}>Export CSV</button>
      </div>
      {err && <p role="alert" className="error">{err}</p>}
      <table className="grid" aria-label={`${def.plural} table`}>
        <thead>
          <tr>
            <th>No.</th><th>Title</th><th className="col-owner">Owner</th><th>Status</th>
            {def.priorityLabel && <th>{def.priorityLabel}</th>}
            {def.key === "risk" && <th>Severity</th>}
            {def.dateLabel && <th>{def.dateLabel}</th>}
            <th className="col-comments">Comments</th>
            <th><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {items === null && <tr><td colSpan={9}>Loading…</td></tr>}
          {items?.length === 0 && <tr><td colSpan={9}>{archived ? "No archived items." : `No ${def.plural.toLowerCase()} match.`}</td></tr>}
          {items?.map((i) => (
            <tr key={i.no} className={i.overdue ? "critical" : undefined} data-overdue={i.overdue ? "true" : "false"}>
              <td>{i.code}</td><td>{i.title}</td><td className="col-owner">{i.owner}</td><td>{i.status}</td>
              {def.priorityLabel && <td>{i.priority}</td>}
              {def.key === "risk" && <td>{i.severity}</td>}
              {def.dateLabel && <td>{i.date ?? ""}{i.overdue ? " (overdue)" : ""}</td>}
              <td className="col-comments" title={i.latestComment || undefined}>{i.latestComment ? `${i.latestComment}${(i.commentCount ?? 0) > 1 ? ` (+${(i.commentCount ?? 1) - 1} more)` : ""}` : ""}</td>
              <td><button aria-label={`Open ${i.code}`} onClick={() => setOpen(i.no)}>Open</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>{total} item{total === 1 ? "" : "s"}</p>
      {open === "new" && <ItemForm key="new" def={def} pid={pid} canWrite={canWrite} detail={null} onSaved={() => { setOpen(null); load(); }} onClose={() => setOpen(null)} />}
      {typeof open === "number" && detail && (
        <ItemForm key={`${detail.item.code}-${detail.item.archived}`} def={def} pid={pid} canWrite={canWrite} detail={detail}
          onSaved={() => { load(); loadDetail(open); }} onClose={() => setOpen(null)} />
      )}
    </section>
  );
}

export function ExecutionPage() {
  const { selected } = useProjects();
  const pid = selected?.id;
  const [tab, setTab] = useState("Overview");
  const [kinds, setKinds] = useState<KindDef[]>([]);
  const [canWrite, setCanWrite] = useState(false);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    api("/api/register-kinds").then(async (r) => (r.ok ? setKinds(await r.json()) : setLoadError(true))).catch(() => setLoadError(true));
  }, []);
  useEffect(() => {
    if (!pid) return;
    api(`/api/projects/${pid}/access`).then(async (r) => setCanWrite(r.ok && (await r.json()).access === "write")).catch(() => setCanWrite(false));
  }, [pid]);

  if (!selected || !pid) return <PageShell title="Execution"><p>No project selected. Choose a project to view its registers.</p></PageShell>;
  const current = TABS.find((t) => t.label === tab)!;
  const def = current.kind ? kinds.find((k) => k.key === current.kind) : undefined;

  return (
    <PageShell title="Execution">
      <p>{selected.id} · {selected.name}</p>
      <div role="tablist" aria-label="Execution sections" className="toolbar">
        {TABS.map((t) => <button key={t.label} role="tab" aria-selected={tab === t.label} onClick={() => setTab(t.label)}>{t.label}</button>)}
      </div>
      {loadError && <p role="alert" className="error">Unable to load register definitions.</p>}
      {tab === "Overview" && <Overview key={pid} pid={pid} />}
      {tab === "Milestones" && <Milestones key={pid} pid={pid} />}
      {current.kind && def && <Register key={`${pid}-${def.key}`} def={def} pid={pid} canWrite={canWrite} />}
      <Attachments key={`${pid}-${tab}`} section={`execution:${tab.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`} label={`${tab} files`} />
    </PageShell>
  );
}
