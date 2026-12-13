import { FormEvent, useCallback, useEffect, useState } from "react";
import { FormField, PageShell } from "../components/PageShell";
import { api } from "../context/AuthContext";

interface Entry { id: number; acronym: string; fullTerm: string; definition: string; category: string; related: string[]; referenceUrl: string | null; reviewStatus: string }
interface Data { canEdit: boolean; categories: string[]; total: number; items: Entry[] }
const EMPTY = { acronym: "", fullTerm: "", definition: "", category: "", related: "", referenceUrl: "" };

export function PMAcronymsPage() {
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [form, setForm] = useState(EMPTY);

  const load = useCallback(() => {
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    if (category) p.set("category", category);
    const qs = p.toString();
    api(`/api/acronyms${qs ? `?${qs}` : ""}`).then(async (r) => {
      if (!r.ok) return setErr("Unable to load acronyms.");
      setErr("");
      setData((await r.json()) as Data);
    });
  }, [q, category]);
  useEffect(load, [load]);

  const send = async (path: string, method: string, body?: object) => {
    const r = await api(path, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    if (!r.ok) {
      setErr(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Request failed.");
      return false;
    }
    setErr("");
    load();
    return true;
  };
  const startEdit = (e: Entry | null) => {
    setEditing(e ? e.id : "new");
    setForm(e ? { acronym: e.acronym, fullTerm: e.fullTerm, definition: e.definition, category: e.category, related: e.related.join(", "), referenceUrl: e.referenceUrl ?? "" } : EMPTY);
  };
  const save = async (ev: FormEvent) => {
    ev.preventDefault();
    const body = { ...form, related: form.related.split(",").map((s) => s.trim()).filter(Boolean) };
    if (await send(editing === "new" ? "/api/acronyms" : `/api/acronyms/${editing}`, editing === "new" ? "POST" : "PATCH", body)) setEditing(null);
  };
  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
  const letters = [...new Set((data?.items ?? []).map((i) => i.acronym[0].toUpperCase()))];

  return (
    <PageShell title="PM Acronyms">
      <p className="notice" role="note">
        Seeded entries are general project-management definitions awaiting review by an administrator. Lumen-specific meanings are not assumed.
      </p>
      <div className="toolbar">
        <FormField label="Search" id="ac-q"><input id="ac-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} /></FormField>
        <FormField label="Category" id="ac-cat">
          <select id="ac-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">All</option>
            {data?.categories.map((c) => <option key={c}>{c}</option>)}
          </select>
        </FormField>
        {data?.canEdit && <button type="button" onClick={() => startEdit(null)}>Add term</button>}
      </div>
      {err && <p role="alert" className="error">{err}</p>}
      {editing !== null && (
        <form className="card" onSubmit={save} aria-label="Acronym form">
          <FormField label="Acronym" id="f-ac"><input id="f-ac" required maxLength={30} value={form.acronym} onChange={set("acronym")} /></FormField>
          <FormField label="Full term" id="f-ft"><input id="f-ft" required maxLength={200} value={form.fullTerm} onChange={set("fullTerm")} /></FormField>
          <FormField label="Definition" id="f-df"><textarea id="f-df" required maxLength={2000} value={form.definition} onChange={set("definition")} /></FormField>
          <FormField label="Category" id="f-ct"><input id="f-ct" required maxLength={60} list="ac-cats" value={form.category} onChange={set("category")} /></FormField>
          <datalist id="ac-cats">{data?.categories.map((c) => <option key={c} value={c} />)}</datalist>
          <FormField label="Related terms (comma separated)" id="f-rl"><input id="f-rl" value={form.related} onChange={set("related")} /></FormField>
          <FormField label="Reference link (http or https)" id="f-ur"><input id="f-ur" type="url" value={form.referenceUrl} onChange={set("referenceUrl")} /></FormField>
          <button type="submit">Save</button> <button type="button" onClick={() => setEditing(null)}>Cancel</button>
        </form>
      )}
      <nav aria-label="Jump to letter">
        {letters.map((l) => <a key={l} href={`#ac-letter-${l}`}>{l} </a>)}
      </nav>
      <p>{data ? `${data.items.length} of ${data.total} entries` : "Loading…"}</p>
      {data && data.items.length === 0 && <p>No acronyms match.</p>}
      {data && data.items.length > 0 && (
        <table className="grid">
          <caption className="sr-only">Project management acronyms</caption>
          <thead>
            <tr><th>Acronym</th><th>Full term</th><th>Definition</th><th>Category</th><th>Related</th><th>Reference</th>{data.canEdit && <th>Actions</th>}</tr>
          </thead>
          <tbody>
            {data.items.map((e, i) => (
              <tr key={e.id}>
                <th scope="row" id={i === 0 || data.items[i - 1].acronym[0].toUpperCase() !== e.acronym[0].toUpperCase() ? `ac-letter-${e.acronym[0].toUpperCase()}` : undefined}>
                  {e.acronym}
                  {e.reviewStatus !== "Reviewed" && <><br /><small>({e.reviewStatus})</small></>}
                </th>
                <td>{e.fullTerm}</td>
                <td>{e.definition}</td>
                <td>{e.category}</td>
                <td>{e.related.map((r) => <button key={r} type="button" className="link" onClick={() => setQ(r)}>{r}</button>)}</td>
                <td>{e.referenceUrl ? <a href={e.referenceUrl} target="_blank" rel="noopener noreferrer">Reference</a> : "—"}</td>
                {data.canEdit && (
                  <td>
                    <button type="button" onClick={() => startEdit(e)} aria-label={`Edit ${e.acronym}`}>Edit</button>
                    {e.reviewStatus !== "Reviewed" && <button type="button" onClick={() => send(`/api/acronyms/${e.id}/review`, "POST")} aria-label={`Mark ${e.acronym} reviewed`}>Mark reviewed</button>}
                    <button type="button" onClick={() => window.confirm(`Archive ${e.acronym}?`) && send(`/api/acronyms/${e.id}`, "DELETE")} aria-label={`Archive ${e.acronym}`}>Archive</button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </PageShell>
  );
}
