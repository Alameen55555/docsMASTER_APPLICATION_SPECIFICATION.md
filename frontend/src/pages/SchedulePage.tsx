import { Attachments } from "../components/Attachments";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PageShell } from "../components/PageShell";
import { api } from "../context/AuthContext";
import { useProjects } from "../context/ProjectContext";
import { ScheduleSplit } from "./ScheduleSplit";
import { CalendarView, CriticalPathView, GanttView, KanbanView, MilestoneView, PortfolioTimelineView, type Schedule, type Task } from "./ScheduleViews";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const VIEWS = ["Grid + Gantt", "Grid", "Gantt", "Calendar", "Milestone", "Kanban", "Critical Path", "Portfolio Timeline"] as const;
const PRIORITIES = ["Low", "Medium", "High", "Critical"];
type View = (typeof VIEWS)[number];

function Cell({ value, label, onCommit, disabled, type = "text", width }: { value: string | number; label: string; onCommit: (v: string) => void; disabled?: boolean; type?: string; width?: string }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  const commit = () => { if (v !== String(value)) onCommit(v); };
  return (
    <input
      aria-label={label} type={type} value={v} disabled={disabled} style={{ width }}
      onChange={(e) => setV(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setV(String(value)); }}
    />
  );
}

export function SchedulePage() {
  const { selected } = useProjects();
  const pid = selected?.id;
  const [data, setData] = useState<Schedule | null>(null);
  const [canWrite, setCanWrite] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [search, setSearch] = useState("");
  const [criticalOnly, setCriticalOnly] = useState(false);
  const [showCal, setShowCal] = useState(false);
  const [holiday, setHoliday] = useState("");
  const [blName, setBlName] = useState("");
  const [info, setInfo] = useState<string | null>(null);
  const [view, setView] = useState<View>("Grid + Gantt");
  const [templates, setTemplates] = useState<{ key: string; label: string }[]>([]);
  const [tpl, setTpl] = useState("");
  const [importText, setImportText] = useState("");
  const [importMsg, setImportMsg] = useState<string[]>([]);
  const [showImport, setShowImport] = useState(false);

  const load = useCallback(async () => {
    if (!pid) return;
    try {
      const [s, a] = await Promise.all([api(`/api/projects/${pid}/schedule`), api(`/api/projects/${pid}/access`)]);
      if (!s.ok) { setLoadError("Unable to load the schedule."); return; }
      setData(await s.json());
      setLoadError(null);
      setCanWrite(a.ok ? (await a.json()).access === "write" : false);
    } catch {
      setLoadError("Unable to load the schedule.");
    }
  }, [pid]);
  useEffect(() => { setData(null); load(); }, [load]);
  useEffect(() => {
    api("/api/schedule-templates").then((r) => (r.ok ? r.json() : [])).then((t) => Array.isArray(t) && setTemplates(t)).catch(() => undefined);
  }, []);

  // Every mutation returns the recomputed schedule, or a 400 listing every problem.
  const send = async (path: string, method: string, body?: unknown) => {
    setErrors([]);
    setInfo(null);
    const r = await api(`/api/projects/${pid}${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      setErrors(j.issues ?? [j.error ?? "Request failed"]);
      await load();
      return false;
    }
    if (j.tasks) setData(j);
    return true;
  };

  const rows = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    const byNo = new Map(data.tasks.map((t) => [t.no, t]));
    const hidden = (t: Task) => {
      for (let p = t.parentNo; p !== null; p = byNo.get(p)?.parentNo ?? null) if (collapsed.has(p)) return true;
      return false;
    };
    return data.tasks.filter((t) => !hidden(t) && (!q || t.name.toLowerCase().includes(q) || t.computed?.wbs === q) && (!criticalOnly || t.computed?.critical));
  }, [data, collapsed, search, criticalOnly]);

  // Rows are listed in WBS order by the server only via position, so sort by WBS numerically.
  const ordered = useMemo(() => {
    const key = (t: Task) => (t.computed?.wbs ?? "").split(".").map((n) => n.padStart(6, "0")).join(".");
    return [...rows].sort((a, b) => key(a).localeCompare(key(b)));
  }, [rows]);

  if (!selected) return <PageShell title="Project Schedule"><p>No project selected. Choose a project to view its schedule.</p></PageShell>;
  if (loadError) return <PageShell title="Project Schedule"><p role="alert" className="error">{loadError}</p></PageShell>;
  if (!data) return <PageShell title="Project Schedule"><p>Loading schedule…</p></PageShell>;

  const h = data.health;
  const edit = (no: number, patch: object) => send(`/tasks/${no}`, "PATCH", patch);
  const num = (s: string) => (s.trim() === "" || Number.isNaN(Number(s)) ? NaN : Number(s));
  const saveCalendar = (workdays: number[], holidays: string[]) => send("/calendar", "PUT", { workdays, holidays });

  const exportCsv = async () => {
    const r = await api(`/api/projects/${pid}/schedule/export.csv`);
    if (!r.ok) { setErrors(["Export failed"]); return; }
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = `${pid}-schedule.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const runImport = async (commit: boolean) => {
    setErrors([]);
    const r = await api(`/api/projects/${pid}/schedule/import`, { method: "POST", body: JSON.stringify({ csv: importText, commit }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { setImportMsg([j.error ?? "Import failed", ...(j.issues ?? []), ...(j.warnings ?? [])]); return; }
    if (commit) { setData(j); setImportText(""); setImportMsg(["Import complete."]); return; }
    setImportMsg([`Valid: ${j.tasks} tasks would be added. Nothing has been saved.`, ...(j.warnings ?? [])]);
  };

  return (
    <PageShell title="Project Schedule">
      <p>{selected.id} · {selected.name} · Project start {data.projectStart}</p>

      {h && (
        <section aria-label="Schedule health" className="health">
          <ul>
            <li>Tasks: {h.total}</li>
            <li>Completed: {h.completed}</li>
            <li>In progress: {h.inProgress}</li>
            <li>Not started: {h.notStarted}</li>
            <li>Overdue: {h.overdue}</li>
            <li>Critical: {h.critical}</li>
            <li>Unassigned: {h.unassigned}</li>
            <li>Finish: {h.projectFinish ?? "—"}</li>
            <li>Finish vs baseline{data.baselineVersion ? ` v${data.baselineVersion}` : ""}: {h.finishVariance === null ? "no baseline" : `${h.finishVariance > 0 ? "+" : ""}${h.finishVariance} working days`}</li>
          </ul>
        </section>
      )}

      {errors.length > 0 && (
        <div role="alert" className="error">
          <strong>Change rejected:</strong>
          <ul>{errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
        </div>
      )}
      {info && <p role="status">{info}</p>}

      <div role="tablist" aria-label="Schedule views" className="toolbar">
        {VIEWS.map((v) => (
          <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)}>{v}</button>
        ))}
      </div>

      {view === "Gantt" && <GanttView data={data} edit={edit} canWrite={canWrite} />}
      {view === "Calendar" && <CalendarView data={data} />}
      {view === "Milestone" && <MilestoneView data={data} />}
      {view === "Kanban" && <KanbanView data={data} edit={edit} canWrite={canWrite} />}
      {view === "Critical Path" && <CriticalPathView data={data} />}
      {view === "Portfolio Timeline" && <PortfolioTimelineView />}

      {(view === "Grid" || view === "Grid + Gantt") && <>
      <div className="toolbar" role="toolbar" aria-label="Schedule tools">
        {view === "Grid" && canWrite && <button onClick={() => send("/tasks", "POST", { name: "New task" })}>Add task</button>}
        {view === "Grid" && <label>Search <input aria-label="Search tasks" value={search} onChange={(e) => setSearch(e.target.value)} /></label>}
        {view === "Grid" && <label><input type="checkbox" checked={criticalOnly} onChange={(e) => setCriticalOnly(e.target.checked)} /> Critical only</label>}
        <button onClick={() => setShowCal((s) => !s)} aria-expanded={showCal}>Working calendar</button>
        <button onClick={exportCsv}>Export CSV</button>
        {canWrite && <button onClick={() => setShowImport((s) => !s)} aria-expanded={showImport}>Import CSV</button>}
        {canWrite && templates.length > 0 && (
          <span>
            <select aria-label="Schedule template" value={tpl} onChange={(e) => setTpl(e.target.value)}>
              <option value="">Template…</option>
              {templates.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
            </select>{" "}
            <button disabled={!tpl} onClick={async () => { if (await send("/schedule/template", "POST", { key: tpl })) { setTpl(""); setInfo("Template tasks appended. Durations are placeholders to edit."); } }}>Add template tasks</button>
          </span>
        )}
      </div>

      {showImport && canWrite && (
        <section aria-label="CSV import">
          <h2>Import tasks from CSV</h2>
          <p>
            Required columns: Task ID, Task Name (file-local whole-number IDs). Optional: Parent ID, Duration, Start, Predecessors, % Complete, Assigned To, Milestone, Priority, Notes, Actual Start, Actual Finish.
            Imported tasks are appended; other columns are ignored. Not a Microsoft Project file format.
          </p>
          <textarea aria-label="CSV text" rows={6} cols={80} value={importText} onChange={(e) => setImportText(e.target.value)} />
          <div>
            <input type="file" accept=".csv,text/csv" aria-label="CSV file" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setImportText(await f.text()); }} />{" "}
            <button disabled={!importText.trim()} onClick={() => runImport(false)}>Preview</button>{" "}
            <button disabled={!importText.trim()} onClick={() => runImport(true)}>Import</button>
          </div>
          {importMsg.length > 0 && <ul aria-label="Import results">{importMsg.map((m, i) => <li key={i}>{m}</li>)}</ul>}
        </section>
      )}

      {showCal && (
        <section aria-label="Working calendar">
          <h2>Working calendar</h2>
          <div>
            {DAYS.map((d, i) => (
              <label key={d} style={{ marginRight: ".75rem" }}>
                <input
                  type="checkbox" checked={data.calendar.workdays.includes(i)} disabled={!canWrite}
                  onChange={(e) => saveCalendar(e.target.checked ? [...data.calendar.workdays, i] : data.calendar.workdays.filter((x) => x !== i), data.calendar.holidays)}
                /> {d}
              </label>
            ))}
          </div>
          <p>Holidays: {data.calendar.holidays.length === 0 && "none"}</p>
          <ul>
            {data.calendar.holidays.map((d) => (
              <li key={d}>{d} {canWrite && <button onClick={() => saveCalendar(data.calendar.workdays, data.calendar.holidays.filter((x) => x !== d))}>Remove {d}</button>}</li>
            ))}
          </ul>
          {canWrite && (
            <div>
              <label>Add holiday <input type="date" value={holiday} onChange={(e) => setHoliday(e.target.value)} /></label>{" "}
              <button disabled={!holiday} onClick={async () => { if (await saveCalendar(data.calendar.workdays, [...data.calendar.holidays, holiday])) setHoliday(""); }}>Add holiday</button>
            </div>
          )}
        </section>
      )}

      {view === "Grid + Gantt" && <ScheduleSplit data={data} edit={edit} act={send} canWrite={canWrite} />}
      {view === "Grid" && <div className="grid-scroll">
        <table className="grid" aria-label="Schedule grid">
          <thead>
            <tr>
              <th>WBS</th><th>ID</th><th>Task</th><th>Dur (d)</th><th>Start</th><th>Finish</th><th>Predecessors</th><th>Successors</th>
              <th>%</th><th>Status</th><th>Priority</th><th>Assigned</th><th>Actual start</th><th>Actual finish</th><th>Float</th><th>Baseline finish</th><th>Var (d)</th><th>Mode</th><th>MS</th><th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {ordered.length === 0 && <tr><td colSpan={20}>{data.tasks.length ? "No tasks match the filter." : "No tasks yet."}</td></tr>}
            {ordered.map((t) => {
              const c = t.computed;
              const dis = !canWrite;
              return (
                <tr key={t.no} className={c?.critical ? "critical" : undefined} data-critical={c?.critical ? "true" : "false"}>
                  <td>{c?.wbs}</td>
                  <td>{t.no}</td>
                  <td style={{ paddingLeft: `${(c?.level ?? 0) * 1.25 + 0.25}rem` }}>
                    {c?.isParent && (
                      <button
                        aria-label={`${collapsed.has(t.no) ? "Expand" : "Collapse"} ${t.name}`}
                        onClick={() => setCollapsed((s) => { const n = new Set(s); if (n.has(t.no)) n.delete(t.no); else n.add(t.no); return n; })}
                      >{collapsed.has(t.no) ? "▸" : "▾"}</button>
                    )}
                    <Cell label={`Name of task ${t.no}`} value={t.name} disabled={dis} onCommit={(v) => edit(t.no, { name: v })} />
                  </td>
                  <td>
                    {c?.isParent || t.milestone ? c?.duration : (
                      <Cell label={`Duration of task ${t.no}`} type="number" width="4rem" value={t.duration} disabled={dis}
                        onCommit={(v) => { const n = num(v); if (Number.isNaN(n)) setErrors(["Duration must be a whole number"]); else edit(t.no, { duration: n }); }} />
                    )}
                  </td>
                  <td>
                    {c?.isParent ? c.start : (
                      <Cell label={`Start of task ${t.no}`} type="date" value={t.mode === "manual" ? t.start ?? "" : c?.start ?? ""} disabled={dis}
                        onCommit={(v) => edit(t.no, { start: v || null })} />
                    )}
                  </td>
                  <td>{c?.finish}</td>
                  <td>
                    {c?.isParent ? "" : (
                      <Cell label={`Predecessors of task ${t.no}`} width="6rem" value={t.predecessors} disabled={dis} onCommit={(v) => edit(t.no, { predecessors: v })} />
                    )}
                  </td>
                  <td>{t.successors.join(", ")}</td>
                  <td>
                    {c?.isParent ? `${c.percent}%` : (
                      <Cell label={`Percent complete of task ${t.no}`} type="number" width="4rem" value={t.percent} disabled={dis}
                        onCommit={(v) => { const n = num(v); if (Number.isNaN(n)) setErrors(["Percent must be a whole number"]); else edit(t.no, { percent: n }); }} />
                    )}
                  </td>
                  <td>{c?.status}</td>
                  <td>
                    <select aria-label={`Priority of task ${t.no}`} value={t.priority} disabled={dis} onChange={(e) => edit(t.no, { priority: e.target.value })}>
                      {PRIORITIES.map((p) => <option key={p}>{p}</option>)}
                    </select>
                  </td>
                  <td><Cell label={`Assigned to for task ${t.no}`} width="7rem" value={t.assigned} disabled={dis} onCommit={(v) => edit(t.no, { assigned: v })} /></td>
                  <td><Cell label={`Actual start of task ${t.no}`} type="date" value={t.actualStart ?? ""} disabled={dis} onCommit={(v) => edit(t.no, { actualStart: v || null })} /></td>
                  <td><Cell label={`Actual finish of task ${t.no}`} type="date" value={t.actualFinish ?? ""} disabled={dis} onCommit={(v) => edit(t.no, { actualFinish: v || null })} /></td>
                  <td>{c?.totalFloat ?? ""}{c?.critical ? " (critical)" : ""}</td>
                  <td>{c?.baselineFinish ?? ""}</td>
                  <td>{c?.finishVariance ?? ""}</td>
                  <td>
                    {c?.isParent ? "Summary" : (
                      <select aria-label={`Mode of task ${t.no}`} value={t.mode} disabled={dis}
                        onChange={(e) => edit(t.no, e.target.value === "manual" ? { mode: "manual", start: c?.start } : { mode: "auto" })}>
                        <option value="auto">Auto</option><option value="manual">Manual</option>
                      </select>
                    )}
                  </td>
                  <td>
                    {!c?.isParent && <input type="checkbox" aria-label={`Milestone ${t.no}`} checked={t.milestone} disabled={dis} onChange={(e) => edit(t.no, { milestone: e.target.checked })} />}
                  </td>
                  <td>
                    {canWrite && (
                      <span className="row-actions">
                        <button aria-label={`Insert task below ${t.no}`} onClick={() => send("/tasks", "POST", { name: "New task", afterNo: t.no })}>＋</button>
                        <button aria-label={`Indent task ${t.no}`} onClick={() => send(`/tasks/${t.no}/indent`, "POST")}>→</button>
                        <button aria-label={`Outdent task ${t.no}`} onClick={() => send(`/tasks/${t.no}/outdent`, "POST")}>←</button>
                        <button aria-label={`Move task ${t.no} up`} onClick={() => send(`/tasks/${t.no}/move-up`, "POST")}>↑</button>
                        <button aria-label={`Move task ${t.no} down`} onClick={() => send(`/tasks/${t.no}/move-down`, "POST")}>↓</button>
                        <button aria-label={`Duplicate task ${t.no}`} onClick={() => send(`/tasks/${t.no}/duplicate`, "POST")}>⧉</button>
                        <button aria-label={`Delete task ${t.no}`} onClick={() => { if (window.confirm(`Delete "${t.name}"${c?.isParent ? " and all its sub-tasks" : ""}?`)) send(`/tasks/${t.no}`, "DELETE"); }}>🗑</button>
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>}

      {canWrite && (
        <section aria-label="Baseline">
          <h2>Baseline</h2>
          <p>Saving a baseline stores an immutable snapshot of the current computed dates. Variance is measured in working days against the latest baseline.</p>
          <label>Baseline name <input value={blName} onChange={(e) => setBlName(e.target.value)} /></label>{" "}
          <button
            disabled={!blName.trim()}
            onClick={async () => {
              if (await send("/baselines", "POST", { name: blName.trim() })) { setBlName(""); setInfo("Baseline saved."); await load(); }
            }}
          >Save baseline</button>
        </section>
      )}
      </>}
      <Attachments section="schedule" label="Schedule files" />
    </PageShell>
  );
}
