import { useCallback, useEffect, useState } from "react";
import { api } from "../context/AuthContext";

interface Draft {
  no: number; code: string; kind: string; status: string; title: string; notice: string; provider: string;
  paragraphs: { text: string; sources: string[] }[]; missing: string[]; reviewNote: string; humanEdited: boolean; requestedBy: string; reviewedBy: string | null;
}
interface Status { enabled: boolean; provider: string | null; reason: string; kinds: string[] }

export function AiDrafts({ pid, canWrite }: { pid: string; canWrite: boolean }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [kind, setKind] = useState("status");
  const [current, setCurrent] = useState<Draft | null>(null);
  const [edit, setEdit] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(() => {
    api("/api/ai/status").then(async (r) => r.ok && setStatus(await r.json()));
    api(`/api/projects/${pid}/ai/drafts`).then(async (r) => r.ok && setDrafts(await r.json()));
  }, [pid]);
  useEffect(load, [load]);

  const call = async (path: string, body: object) => {
    const r = await api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = (await r.json().catch(() => ({}))) as Draft & { error?: string };
    if (!r.ok) { setErr(j.error ?? "Request failed."); return null; }
    setErr("");
    load();
    return j;
  };
  const show = (d: Draft) => { setCurrent(d); setEdit(d.paragraphs.map((p) => p.text)); setNote(""); };

  return (
    <section aria-label="AI drafts">
      <p className="notice" role="note">
        {status?.enabled
          ? `AI drafting uses the "${status.provider}" provider, which runs inside this application and sends no data to external models. Drafts are not facts: review every statement against its sources before approving.`
          : `AI drafting is disabled. ${status?.reason ?? ""}`}
      </p>
      {err && <p role="alert" className="error">{err}</p>}
      {status?.enabled && canWrite && (
        <div className="toolbar">
          <label htmlFor="ai-kind">Draft type</label>
          <select id="ai-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
            {status.kinds.map((k) => <option key={k}>{k}</option>)}
          </select>
          <button type="button" onClick={async () => { const d = await call(`/api/projects/${pid}/ai/drafts`, { kind }); if (d) show(d); }}>Generate draft</button>
        </div>
      )}
      {drafts.length === 0 ? <p>No AI drafts yet.</p> : (
        <table className="grid" aria-label="AI drafts table">
          <thead><tr><th>Draft</th><th>Type</th><th>Status</th><th>Requested by</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {drafts.map((d) => (
              <tr key={d.no}>
                <th scope="row">{d.code}</th><td>{d.kind}</td><td>{d.status}</td><td>{d.requestedBy}</td>
                <td><button type="button" onClick={() => show(d)}>Open {d.code}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {current && (
        <article className="card" aria-label={`Draft ${current.code}`}>
          <h2>{current.title}</h2>
          <p className="notice" role="note">{current.notice}</p>
          {current.paragraphs.length === 0 && <p>The draft contains no statements because no supporting records exist.</p>}
          {current.paragraphs.map((p, i) => (
            <div key={i}>
              {current.status === "Draft" && canWrite
                ? <textarea aria-label={`Statement ${i + 1}`} value={edit[i] ?? p.text} onChange={(e) => setEdit(edit.map((t, j) => (j === i ? e.target.value : t)))} />
                : <p>{p.text}</p>}
              <small>Sources: {p.sources.join(", ")}</small>
            </div>
          ))}
          {current.missing.length > 0 && (
            <div>
              <h3>Missing or incomplete data</h3>
              <ul>{current.missing.map((m) => <li key={m}>{m}</li>)}</ul>
            </div>
          )}
          {current.status !== "Draft" && <p>{current.status} by {current.reviewedBy}{current.humanEdited ? " (edited)" : ""}. {current.reviewNote}</p>}
          {current.status === "Draft" && canWrite && (
            <div className="toolbar">
              <label htmlFor="ai-note">Review note (required to reject)</label>
              <input id="ai-note" value={note} onChange={(e) => setNote(e.target.value)} />
              <button type="button" onClick={async () => { if (await call(`${`/api/projects/${pid}/ai/drafts`}/${current.no}/review`, { decision: "approve", paragraphs: edit, note })) setCurrent(null); }}>Approve draft</button>
              <button type="button" onClick={async () => { if (await call(`/api/projects/${pid}/ai/drafts/${current.no}/review`, { decision: "reject", note })) setCurrent(null); }}>Reject draft</button>
            </div>
          )}
        </article>
      )}
    </section>
  );
}
