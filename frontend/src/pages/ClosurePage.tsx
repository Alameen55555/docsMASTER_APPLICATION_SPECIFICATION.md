import { Attachments } from "../components/Attachments";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { FormField, PageShell } from "../components/PageShell";
import { api } from "../context/AuthContext";
import { useProjects } from "../context/ProjectContext";

interface Item { no: number; code: string; kind: string; title: string; status: string; owner: string; date: string | null; notes: string; detail: string }
interface State { acceptanceStatus: string; acceptedBy: string; acceptanceDate: string | null; acceptanceNotes: string; closureDate: string | null; closedAt: string | null; closedBy: string | null }
interface Readiness { ready: boolean; blockers: string[]; warnings: string[]; openRisks: { code: string; title: string }[]; openIssues: { code: string; title: string }[] }
interface Closure {
  state: State; readiness: Readiness; template: string[]; acceptanceStatuses: string[];
  kinds: Record<string, { label: string; statuses: string[] }>; checklist: Item[]; deliverables: Item[]; lessons: Item[];
}
interface Benefit {
  no: number; code: string; kpi: string; unit: string; baseline: number | null; target: number | null; owner: string; status: string; comments: string;
  measurements: { measuredOn: string; actual: number; comments: string }[]; monthsMeasured: number; requiredMonths: number; monitoringComplete: boolean;
}

const TABS = ["Completion Checklist", "Customer Acceptance", "Final Deliverables", "Lessons Learned", "Closure Report", "Benefits Realization"];

async function problem(r: Response) {
  const j = await r.json().catch(() => ({}));
  const e = j as { error?: string; blockers?: string[] };
  return [e.error ?? "Request failed", ...(e.blockers ?? [])].join(" ");
}

interface Ctx { pid: string; canWrite: boolean; data: Closure; reload: () => void; setErr: (m: string) => void }

function ItemsTab({ kind, ctx, items }: { kind: "checklist" | "deliverable" | "lesson"; ctx: Ctx; items: Item[] }) {
  const { pid, canWrite, data, reload, setErr } = ctx;
  const closed = data.state.closedAt !== null;
  const editable = canWrite && !closed;
  const statuses = data.kinds[kind].statuses;
  const [form, setForm] = useState({ title: "", status: statuses[0], owner: "", date: "", notes: "", detail: "" });
  const lesson = kind === "lesson";

  const send = async (path: string, method: string, body?: object) => {
    setErr("");
    const r = await api(`/api/projects/${pid}/closure${path}`, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    if (!r.ok) { setErr(await problem(r)); return false; }
    reload();
    return true;
  };
  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (await send("/items", "POST", { kind, ...form, date: form.date || null })) setForm({ title: "", status: statuses[0], owner: "", date: "", notes: "", detail: "" });
  };

  return (
    <section aria-label={data.kinds[kind].label + " list"}>
      {closed && <p className="notice" role="note">Closure is approved, so these records are locked. Reopen closure on the Closure Report tab to change them.</p>}
      {kind === "checklist" && editable && <button onClick={() => send("/checklist/template", "POST", {})}>Add template items</button>}
      <table className="grid" aria-label={`${data.kinds[kind].label} table`}>
        <thead><tr><th>ID</th><th>{lesson ? "Lesson" : "Item"}</th><th>{lesson ? "Category" : "Status"}</th><th>Owner</th><th>{kind === "deliverable" ? "Due" : "Date"}</th><th>Notes</th>{lesson && <th>Recommendation</th>}<th><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>
          {items.map((i) => (
            <tr key={i.code}>
              <td>{i.code}</td><td>{i.title}</td>
              <td>
                <select aria-label={`Status of ${i.code}`} value={i.status} disabled={!editable} onChange={(e) => send(`/items/${kind}/${i.no}`, "PATCH", { status: e.target.value })}>
                  {statuses.map((s) => <option key={s}>{s}</option>)}
                </select>
              </td>
              <td>{i.owner || "—"}</td><td>{i.date ?? "—"}</td><td>{i.notes || "—"}</td>{lesson && <td>{i.detail || "—"}</td>}
              <td>{editable && <button aria-label={`Delete ${i.code}`} onClick={() => send(`/items/${kind}/${i.no}`, "DELETE")}>Delete</button>}</td>
            </tr>
          ))}
          {!items.length && <tr><td colSpan={lesson ? 8 : 7}>None recorded.</td></tr>}
        </tbody>
      </table>
      {editable && (
        <form onSubmit={add} aria-label={`Add ${data.kinds[kind].label}`} className="toolbar">
          <FormField label={lesson ? "Lesson" : "Title"} id={`cl-${kind}-title`}><input id={`cl-${kind}-title`} required maxLength={300} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></FormField>
          <FormField label={lesson ? "Category" : "Status"} id={`cl-${kind}-status`}>
            <select id={`cl-${kind}-status`} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>{statuses.map((s) => <option key={s}>{s}</option>)}</select>
          </FormField>
          <FormField label="Owner" id={`cl-${kind}-owner`}><input id={`cl-${kind}-owner`} value={form.owner} onChange={(e) => setForm({ ...form, owner: e.target.value })} /></FormField>
          <FormField label={kind === "deliverable" ? "Due date" : "Date"} id={`cl-${kind}-date`}><input id={`cl-${kind}-date`} type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></FormField>
          <FormField label="Notes" id={`cl-${kind}-notes`}><input id={`cl-${kind}-notes`} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></FormField>
          {lesson && <FormField label="Recommendation" id="cl-lesson-detail"><input id="cl-lesson-detail" value={form.detail} onChange={(e) => setForm({ ...form, detail: e.target.value })} /></FormField>}
          <button type="submit">Add</button>
        </form>
      )}
    </section>
  );
}

function Acceptance({ ctx }: { ctx: Ctx }) {
  const { pid, canWrite, data, reload, setErr } = ctx;
  const s = data.state;
  const [f, setF] = useState({ status: s.acceptanceStatus, acceptedBy: s.acceptedBy, date: s.acceptanceDate ?? "", notes: s.acceptanceNotes });
  const editable = canWrite && s.closedAt === null;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setErr("");
    const r = await api(`/api/projects/${pid}/closure/acceptance`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...f, date: f.date || null }) });
    if (!r.ok) return setErr(await problem(r));
    reload();
  };
  return (
    <form onSubmit={save} aria-label="Customer acceptance">
      <p>Record the customer's decision exactly as given. Acceptance must be Accepted or Accepted with Conditions before closure can be approved.</p>
      <FormField label="Acceptance status" id="ca-status"><select id="ca-status" disabled={!editable} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>{data.acceptanceStatuses.map((x) => <option key={x}>{x}</option>)}</select></FormField>
      <FormField label="Responded by" id="ca-by"><input id="ca-by" disabled={!editable} value={f.acceptedBy} onChange={(e) => setF({ ...f, acceptedBy: e.target.value })} /></FormField>
      <FormField label="Decision date" id="ca-date"><input id="ca-date" type="date" disabled={!editable} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></FormField>
      <FormField label="Notes and conditions" id="ca-notes"><textarea id="ca-notes" disabled={!editable} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></FormField>
      {editable && <button type="submit">Save acceptance</button>}
    </form>
  );
}

function Report({ ctx }: { ctx: Ctx }) {
  const { pid, canWrite, data, reload, setErr } = ctx;
  const { readiness: r, state: s } = data;
  const [date, setDate] = useState("");
  const act = async (path: string, body: object) => {
    setErr("");
    const res = await api(`/api/projects/${pid}/closure/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) return setErr(await problem(res));
    reload();
  };
  const exportCsv = async () => {
    const res = await api(`/api/projects/${pid}/closure/export.csv`);
    if (!res.ok) return setErr("Export failed");
    const href = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = href; a.download = `closure-${pid}.csv`; a.click();
    URL.revokeObjectURL(href);
  };
  return (
    <section aria-label="Closure report">
      {s.closedAt ? (
        <p className="notice" role="note">Closure approved on {s.closureDate} by {s.closedBy}. The project status is Closed.</p>
      ) : (
        <div>
          <h2>Closure readiness</h2>
          {r.blockers.length === 0 ? <p>All closure conditions are met.</p> : <ul aria-label="Blockers">{r.blockers.map((b) => <li key={b}>Blocked: {b}</li>)}</ul>}
          {r.warnings.length > 0 && <ul aria-label="Warnings">{r.warnings.map((b) => <li key={b}>Warning: {b}</li>)}</ul>}
        </div>
      )}
      {r.openRisks.length + r.openIssues.length > 0 && (
        <details><summary>Final risks and issues ({r.openRisks.length} risks, {r.openIssues.length} issues)</summary>
          <ul>{r.openRisks.map((x) => <li key={x.code}>{x.code} {x.title}</li>)}{r.openIssues.map((x) => <li key={x.code}>{x.code} {x.title}</li>)}</ul>
        </details>
      )}
      <div className="toolbar">
        {canWrite && !s.closedAt && (
          <>
            <FormField label="Closure date" id="cl-date"><input id="cl-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></FormField>
            <button disabled={!r.ready} onClick={() => act("approve", { confirm: true, ...(date ? { closureDate: date } : {}) })}>Approve closure</button>
          </>
        )}
        {canWrite && s.closedAt && <button onClick={() => act("reopen", {})}>Reopen closure</button>}
        <button onClick={exportCsv}>Export CSV</button>
        <Link to="/reporting">Build a Closure report in Reporting</Link>
      </div>
    </section>
  );
}

function Benefits({ ctx }: { ctx: Ctx }) {
  const { pid, canWrite, setErr } = ctx;
  const [data, setData] = useState<{ statuses: string[]; benefits: Benefit[] } | null>(null);
  const [form, setForm] = useState({ kpi: "", unit: "", baseline: "", target: "", owner: "" });
  const [meas, setMeas] = useState<Record<number, { on: string; actual: string }>>({});
  const load = useCallback(() => {
    api(`/api/projects/${pid}/closure/benefits`).then(async (r) => (r.ok ? setData(await r.json()) : setErr("Unable to load benefits."))).catch(() => setErr("Unable to load benefits."));
  }, [pid, setErr]);
  useEffect(load, [load]);
  const send = async (path: string, method: string, body: object) => {
    setErr("");
    const r = await api(`/api/projects/${pid}/closure/benefits${path}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) { setErr(await problem(r)); return false; }
    load();
    return true;
  };
  const n = (v: string) => (v.trim() === "" ? null : Number(v));
  if (!data) return <p>Loading…</p>;
  return (
    <section aria-label="Benefits realization">
      <p>Each benefit is measured over time. Monitoring is complete when measurements exist in at least {data.benefits[0]?.requiredMonths ?? 3} different months. Benefits stay editable after closure.</p>
      <table className="grid" aria-label="Benefits table">
        <thead><tr><th>ID</th><th>KPI</th><th>Unit</th><th>Baseline</th><th>Target</th><th>Latest actual</th><th>Measured on</th><th>Months</th><th>Status</th><th>Owner</th>{canWrite && <th>Add measurement</th>}</tr></thead>
        <tbody>
          {data.benefits.map((b) => {
            const m = meas[b.no] ?? { on: "", actual: "" };
            const last = b.measurements.at(-1);
            return (
              <tr key={b.code}>
                <td>{b.code}</td><td>{b.kpi}</td><td>{b.unit || "—"}</td><td>{b.baseline ?? "—"}</td><td>{b.target ?? "—"}</td>
                <td>{last?.actual ?? "—"}</td><td>{last?.measuredOn ?? "—"}</td>
                <td>{b.monthsMeasured} of {b.requiredMonths}{b.monitoringComplete ? "" : " (incomplete)"}</td>
                <td><select aria-label={`Status of ${b.code}`} disabled={!canWrite} value={b.status} onChange={(e) => send(`/${b.no}`, "PATCH", { status: e.target.value })}>{data.statuses.map((s) => <option key={s}>{s}</option>)}</select></td>
                <td>{b.owner || "—"}</td>
                {canWrite && (
                  <td>
                    <input type="date" aria-label={`Measurement date for ${b.code}`} value={m.on} onChange={(e) => setMeas({ ...meas, [b.no]: { ...m, on: e.target.value } })} />
                    <input type="number" aria-label={`Actual for ${b.code}`} value={m.actual} onChange={(e) => setMeas({ ...meas, [b.no]: { ...m, actual: e.target.value } })} />
                    <button onClick={async () => { if (await send(`/${b.no}/measurements`, "POST", { measuredOn: m.on, actual: m.actual === "" ? null : Number(m.actual) })) setMeas({ ...meas, [b.no]: { on: "", actual: "" } }); }}>Record</button>
                  </td>
                )}
              </tr>
            );
          })}
          {!data.benefits.length && <tr><td colSpan={11}>No benefits or KPIs are defined.</td></tr>}
        </tbody>
      </table>
      {canWrite && (
        <form aria-label="Add benefit" className="toolbar" onSubmit={async (e) => { e.preventDefault(); if (await send("", "POST", { kpi: form.kpi, unit: form.unit, baseline: n(form.baseline), target: n(form.target), owner: form.owner })) setForm({ kpi: "", unit: "", baseline: "", target: "", owner: "" }); }}>
          <FormField label="KPI" id="bn-kpi"><input id="bn-kpi" required value={form.kpi} onChange={(e) => setForm({ ...form, kpi: e.target.value })} /></FormField>
          <FormField label="Unit" id="bn-unit"><input id="bn-unit" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} /></FormField>
          <FormField label="Baseline" id="bn-base"><input id="bn-base" type="number" value={form.baseline} onChange={(e) => setForm({ ...form, baseline: e.target.value })} /></FormField>
          <FormField label="Target" id="bn-target"><input id="bn-target" type="number" value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value })} /></FormField>
          <FormField label="Owner" id="bn-owner"><input id="bn-owner" value={form.owner} onChange={(e) => setForm({ ...form, owner: e.target.value })} /></FormField>
          <button type="submit">Add benefit</button>
        </form>
      )}
    </section>
  );
}

export function ClosurePage() {
  const { selected } = useProjects();
  const pid = selected?.id;
  const [tab, setTab] = useState(TABS[0]);
  const [data, setData] = useState<Closure | null>(null);
  const [canWrite, setCanWrite] = useState(false);
  const [err, setErr] = useState("");

  const reload = useCallback(() => {
    if (!pid) return;
    api(`/api/projects/${pid}/closure`).then(async (r) => (r.ok ? setData(await r.json()) : setErr("Unable to load closure records."))).catch(() => setErr("Unable to load closure records."));
  }, [pid]);
  useEffect(() => {
    setData(null);
    if (!pid) return;
    reload();
    api(`/api/projects/${pid}/access`).then(async (r) => setCanWrite(r.ok && (await r.json()).access === "write")).catch(() => setCanWrite(false));
  }, [pid, reload]);

  if (!selected || !pid) return <PageShell title="Closure"><p>No project selected. Choose a project to manage its closure.</p></PageShell>;
  const ctx = data ? { pid, canWrite, data, reload, setErr } : null;
  return (
    <PageShell title="Closure">
      <p>{selected.id} · {selected.name}</p>
      {!canWrite && <p>You have read-only access.</p>}
      {err && <p role="alert" className="error">{err}</p>}
      <div role="tablist" aria-label="Closure sections" className="toolbar">
        {TABS.map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t}</button>)}
      </div>
      {!ctx ? <p>Loading…</p> : (
        <>
          {tab === "Completion Checklist" && <ItemsTab kind="checklist" ctx={ctx} items={ctx.data.checklist} />}
          {tab === "Customer Acceptance" && <Acceptance key={ctx.data.state.acceptanceStatus + ctx.data.state.closedAt} ctx={ctx} />}
          {tab === "Final Deliverables" && <ItemsTab kind="deliverable" ctx={ctx} items={ctx.data.deliverables} />}
          {tab === "Lessons Learned" && <ItemsTab kind="lesson" ctx={ctx} items={ctx.data.lessons} />}
          {tab === "Closure Report" && <Report ctx={ctx} />}
          {tab === "Benefits Realization" && <Benefits ctx={ctx} />}
        </>
      )}
      <Attachments key={`${pid}-${tab}`} section={`closure:${String(tab).toLowerCase().replace(/[^a-z0-9]+/g, "_")}`} label={`${tab} files`} />
    </PageShell>
  );
}
