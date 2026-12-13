import { Attachments } from "../components/Attachments";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AiDrafts } from "./AiDrafts";
import { FormField, PageShell } from "../components/PageShell";
import { RichTextEditor } from "../components/RichTextEditor";
import { api } from "../context/AuthContext";
import { useProjects } from "../context/ProjectContext";

interface ReportType { key: string; label: string; available: boolean; sections: string[]; note?: string }
interface SectionMeta { key: string; title: string; editable: boolean }
interface Catalog { types: ReportType[]; sections: SectionMeta[] }
interface RenderedSection { key: string; title: string; html: string; missing: string[] }
interface VersionSummary { version: number; status: string; generatedAt: string; generatedBy: string; publishedAt: string | null; publishedBy: string | null; dataGaps: number }
interface ReportRow { no: number; code: string; title: string; type: string; latest: VersionSummary | null; versions: number }
interface Template { id: number; name: string; type: string; sections: string[] }
interface Entry { key: string; on: boolean; narrative: string }

async function problem(r: Response) {
  const j = await r.json().catch(() => ({}));
  return (j as { error?: string }).error ?? "Request failed";
}

async function download(path: string, filename: string | null) {
  const r = await api(path);
  if (!r.ok) throw new Error(await problem(r));
  const href = URL.createObjectURL(await r.blob());
  if (filename) {
    const a = document.createElement("a");
    a.href = href;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(href);
  } else window.open(href, "_blank");
}

function layoutFor(type: ReportType, all: SectionMeta[]): Entry[] {
  const first = type.sections.map((key) => ({ key, on: true, narrative: "" }));
  const rest = all.filter((s) => !type.sections.includes(s.key)).map((s) => ({ key: s.key, on: false, narrative: "" }));
  return [...first, ...rest];
}

function Preview({ sections, generatedAt }: { sections: RenderedSection[]; generatedAt?: string }) {
  const gaps = sections.reduce((n, s) => n + s.missing.length, 0);
  return (
    <section aria-label="Report preview" className="card">
      {generatedAt && <p>Generated {new Date(generatedAt).toLocaleString()} from current records.</p>}
      {gaps > 0 && <p role="status" className="notice">{gaps} data gap(s) found. Review each "Data gaps" note before publishing; missing data is never filled in automatically.</p>}
      {sections.map((s) => (
        // The HTML is built by the server: record text is escaped and narratives are sanitized.
        <div key={s.key} dangerouslySetInnerHTML={{ __html: s.html }} />
      ))}
    </section>
  );
}

function SavedReports({ pid, canWrite, reload, nonce }: { pid: string; canWrite: boolean; reload: () => void; nonce: number }) {
  const [rows, setRows] = useState<ReportRow[] | null>(null);
  const [open, setOpen] = useState<{ row: ReportRow; versions: VersionSummary[] } | null>(null);
  const [view, setView] = useState<{ title: string; sections: RenderedSection[]; generatedAt: string } | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [msg, setMsg] = useState("");

  const load = useCallback(() => {
    api(`/api/projects/${pid}/reports`).then(async (r) => (r.ok ? setRows(await r.json()) : setMsg("Unable to load reports."))).catch(() => setMsg("Unable to load reports."));
  }, [pid]);
  useEffect(load, [load, nonce]);

  const openRow = async (row: ReportRow) => {
    const r = await api(`/api/projects/${pid}/reports/${row.no}`);
    if (!r.ok) return setMsg(await problem(r));
    setOpen({ row, versions: (await r.json()).versions });
    setView(null);
    setReviewed(false);
  };
  const viewVersion = async (v: number) => {
    const r = await api(`/api/projects/${pid}/reports/${open!.row.no}/versions/${v}`);
    if (!r.ok) return setMsg(await problem(r));
    const j = await r.json();
    setView({ title: `${open!.row.code} v${v}`, sections: j.sections, generatedAt: j.generatedAt });
  };
  const publish = async (v: number) => {
    const r = await api(`/api/projects/${pid}/reports/${open!.row.no}/versions/${v}/publish`, { method: "POST", body: JSON.stringify({ reviewed }) });
    if (!r.ok) return setMsg(await problem(r));
    setMsg(`Version ${v} published.`);
    await openRow(open!.row);
    load();
    reload();
  };
  const exp = (v: number, fmt: "doc" | "html" | "csv") => {
    const base = `${pid}-${open!.row.code}-v${v}`;
    download(`/api/projects/${pid}/reports/${open!.row.no}/versions/${v}/export/${fmt}`, fmt === "html" ? null : `${base}.${fmt}`).catch((e: Error) => setMsg(e.message));
  };

  if (!rows) return <p>{msg || "Loading…"}</p>;
  return (
    <section aria-label="Saved reports">
      {msg && <p role="status">{msg}</p>}
      {rows.length === 0 ? <p>No reports have been saved yet. Build one on the Builder tab.</p> : (
        <table className="grid" aria-label="Saved reports table">
          <thead><tr><th>ID</th><th>Title</th><th>Type</th><th>Versions</th><th>Latest status</th><th>Data gaps</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.no}>
                <td>{r.code}</td><td>{r.title}</td><td>{r.type.replace(/_/g, " ")}</td><td>{r.versions}</td>
                <td>{r.latest?.status ?? "—"}</td><td>{r.latest?.dataGaps ?? "—"}</td>
                <td><button onClick={() => openRow(r)} aria-label={`Open ${r.code}`}>Open</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {open && (
        <div className="card" role="group" aria-label={`${open.row.code} versions`}>
          <h2>{open.row.code} · {open.row.title}</h2>
          <p>Versions are frozen when generated; changing records later never alters an earlier version.</p>
          <table className="grid" aria-label="Versions table">
            <thead><tr><th>Version</th><th>Status</th><th>Generated</th><th>Published</th><th>Gaps</th><th>Actions</th></tr></thead>
            <tbody>
              {open.versions.map((v) => (
                <tr key={v.version}>
                  <td>v{v.version}</td><td>{v.status}</td><td>{new Date(v.generatedAt).toLocaleString()} by {v.generatedBy}</td>
                  <td>{v.publishedAt ? `${new Date(v.publishedAt).toLocaleString()} by ${v.publishedBy}` : "—"}</td><td>{v.dataGaps}</td>
                  <td className="toolbar">
                    <button onClick={() => viewVersion(v.version)}>View v{v.version}</button>
                    <button onClick={() => exp(v.version, "doc")}>Word (.doc) v{v.version}</button>
                    <button onClick={() => exp(v.version, "html")}>Printable / PDF v{v.version}</button>
                    <button onClick={() => exp(v.version, "csv")}>CSV v{v.version}</button>
                    {canWrite && v.status === "Draft" && <button disabled={!reviewed} onClick={() => publish(v.version)}>Publish v{v.version}</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {canWrite && (
            <label><input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} /> A person has reviewed this report and its data gaps, and approves publication</label>
          )}
        </div>
      )}
      {view && (<><h2>{view.title}</h2><Preview sections={view.sections} generatedAt={view.generatedAt} /></>)}
    </section>
  );
}

function Builder({ pid, canWrite, onSaved }: { pid: string; canWrite: boolean; onSaved: () => void }) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [type, setType] = useState("executive_status");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [title, setTitle] = useState("");
  const [templates, setTemplates] = useState<Template[]>([]);
  const [tplName, setTplName] = useState("");
  const [saveTo, setSaveTo] = useState("new");
  const [reports, setReports] = useState<ReportRow[]>([]);
  const [preview, setPreview] = useState<{ sections: RenderedSection[]; generatedAt: string } | null>(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    api("/api/report-types").then(async (r) => {
      if (!r.ok) return setErr("Unable to load report types.");
      const c: Catalog = await r.json();
      setCatalog(c);
      setEntries(layoutFor(c.types.find((t) => t.key === "executive_status")!, c.sections));
    }).catch(() => setErr("Unable to load report types."));
  }, []);
  const loadLists = useCallback(() => {
    api(`/api/projects/${pid}/report-templates`).then(async (r) => r.ok && setTemplates(await r.json())).catch(() => undefined);
    api(`/api/projects/${pid}/reports`).then(async (r) => r.ok && setReports(await r.json())).catch(() => undefined);
  }, [pid]);
  useEffect(loadLists, [loadLists]);

  const meta = useMemo(() => new Map((catalog?.sections ?? []).map((s) => [s.key, s])), [catalog]);
  if (!catalog) return <p>{err || "Loading…"}</p>;

  const pickType = (key: string) => {
    setType(key);
    setEntries(layoutFor(catalog.types.find((t) => t.key === key)!, catalog.sections));
    setPreview(null);
    setSaveTo("new");
  };
  const update = (key: string, patch: Partial<Entry>) => setEntries((es) => es.map((e) => (e.key === key ? { ...e, ...patch } : e)));
  const move = (i: number, d: number) => setEntries((es) => {
    const j = i + d;
    if (j < 0 || j >= es.length) return es;
    const c = [...es];
    [c[i], c[j]] = [c[j], c[i]];
    return c;
  });
  const chosen = entries.filter((e) => e.on).map((e) => ({ key: e.key, narrative: e.narrative }));
  const body = { type, title: title.trim() || undefined, sections: chosen };

  const run = async (fn: () => Promise<void>) => {
    setErr(""); setMsg("");
    if (chosen.length === 0) return setErr("Select at least one section.");
    try { await fn(); } catch (e) { setErr((e as Error).message); }
  };
  const doPreview = () => run(async () => {
    const r = await api(`/api/projects/${pid}/reports/preview`, { method: "POST", body: JSON.stringify(body) });
    if (!r.ok) throw new Error(await problem(r));
    const j = await r.json();
    setPreview({ sections: j.sections, generatedAt: j.generatedAt });
  });
  const doSave = () => run(async () => {
    if (saveTo === "new") {
      if (!title.trim()) throw new Error("Enter a report title before saving.");
      const r = await api(`/api/projects/${pid}/reports`, { method: "POST", body: JSON.stringify(body) });
      if (!r.ok) throw new Error(await problem(r));
      setMsg(`Saved as ${(await r.json()).code} (version 1, Draft).`);
    } else {
      const r = await api(`/api/projects/${pid}/reports/${saveTo}/versions`, { method: "POST", body: JSON.stringify({ sections: chosen }) });
      if (!r.ok) throw new Error(await problem(r));
      setMsg(`Saved as version ${(await r.json()).version} (Draft).`);
    }
    loadLists();
    onSaved();
  });
  const saveTemplate = () => run(async () => {
    const r = await api(`/api/projects/${pid}/report-templates`, { method: "POST", body: JSON.stringify({ name: tplName, type, sections: chosen.map((c) => ({ key: c.key })) }) });
    if (!r.ok) throw new Error(await problem(r));
    setTemplates(await r.json());
    setMsg(`Template "${tplName}" saved. Templates store the section layout only, not narrative text.`);
    setTplName("");
  });
  const applyTemplate = (id: string) => {
    const t = templates.find((x) => String(x.id) === id);
    if (!t) return;
    const rest = catalog.sections.filter((s) => !t.sections.includes(s.key)).map((s) => ({ key: s.key, on: false, narrative: "" }));
    setType(t.type);
    setEntries([...t.sections.map((key) => ({ key, on: true, narrative: "" })), ...rest]);
    setPreview(null);
  };

  return (
    <section aria-label="Report builder">
      <p role="note" className="notice">Narratives are written by people; sections are generated from current project records and flag missing data. AI-assisted summaries are separate drafts on the AI drafts tab and are never inserted into reports automatically.</p>
      <div className="toolbar">
        <FormField label="Report type" id="rpt-type">
          <select id="rpt-type" value={type} onChange={(e) => pickType(e.target.value)}>
            {catalog.types.map((t) => <option key={t.key} value={t.key} disabled={!t.available}>{t.label}{t.available ? "" : " (not available yet)"}</option>)}
          </select>
        </FormField>
        <FormField label="Report title" id="rpt-title"><input id="rpt-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></FormField>
        {templates.length > 0 && (
          <FormField label="Apply template" id="rpt-tpl">
            <select id="rpt-tpl" value="" onChange={(e) => applyTemplate(e.target.value)}>
              <option value="">Choose…</option>
              {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </FormField>
        )}
      </div>
      <fieldset>
        <legend>Sections (tick to include; use the arrows to reorder)</legend>
        <ol>
          {entries.map((e, i) => {
            const m = meta.get(e.key)!;
            return (
              <li key={e.key}>
                <label><input type="checkbox" checked={e.on} onChange={(ev) => update(e.key, { on: ev.target.checked })} /> {m.title}</label>{" "}
                <button onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${m.title} up`}>↑</button>
                <button onClick={() => move(i, 1)} disabled={i === entries.length - 1} aria-label={`Move ${m.title} down`}>↓</button>
                {e.on && m.editable && <RichTextEditor label={`${m.title} narrative`} value={e.narrative} onChange={(v) => update(e.key, { narrative: v })} />}
              </li>
            );
          })}
        </ol>
      </fieldset>
      <div className="toolbar">
        <button onClick={doPreview}>Preview</button>
        {canWrite && (
          <>
            <FormField label="Save to" id="rpt-saveto">
              <select id="rpt-saveto" value={saveTo} onChange={(e) => setSaveTo(e.target.value)}>
                <option value="new">New report</option>
                {reports.filter((r) => r.type === type).map((r) => <option key={r.no} value={r.no}>New version of {r.code}</option>)}
              </select>
            </FormField>
            <button onClick={doSave}>Save report</button>
            <FormField label="Template name" id="rpt-tplname"><input id="rpt-tplname" value={tplName} maxLength={100} onChange={(e) => setTplName(e.target.value)} /></FormField>
            <button onClick={saveTemplate} disabled={!tplName.trim()}>Save as template</button>
          </>
        )}
      </div>
      {!canWrite && <p>You have read-only access: you can preview reports but not save them.</p>}
      {err && <p role="alert" className="error">{err}</p>}
      {msg && <p role="status">{msg}</p>}
      {preview && <Preview sections={preview.sections} generatedAt={preview.generatedAt} />}
    </section>
  );
}

export function ReportingPage() {
  const { selected } = useProjects();
  const pid = selected?.id;
  const [tab, setTab] = useState("Builder");
  const [canWrite, setCanWrite] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!pid) return;
    api(`/api/projects/${pid}/access`).then(async (r) => setCanWrite(r.ok && (await r.json()).access === "write")).catch(() => setCanWrite(false));
  }, [pid]);

  if (!selected || !pid) return <PageShell title="Reporting"><p>No project selected. Choose a project to build reports.</p></PageShell>;
  return (
    <PageShell title="Reporting">
      <p>{selected.id} · {selected.name}</p>
      <div role="tablist" aria-label="Reporting sections" className="toolbar">
        {["Builder", "Saved reports", "AI drafts"].map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t}</button>)}
      </div>
      {tab === "Builder" && <Builder key={pid} pid={pid} canWrite={canWrite} onSaved={() => setNonce((n) => n + 1)} />}
      {tab === "Saved reports" && <SavedReports key={pid} pid={pid} canWrite={canWrite} nonce={nonce} reload={() => setNonce((n) => n + 1)} />}
      {tab === "AI drafts" && <AiDrafts key={pid} pid={pid} canWrite={canWrite} />}
      <Attachments key={`${pid}-${tab}`} section={`reporting:${tab.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`} label={`${tab} files`} />
    </PageShell>
  );
}
