import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FormField, PageShell } from "../components/PageShell";
import { api } from "../context/AuthContext";
import { useProjects } from "../context/ProjectContext";

interface Row {
  id: string; name: string; customer: string; portfolio: string; program: string; manager: string; status: string; health: string;
  progress: number; startDate: string | null; targetDate: string | null; forecastFinish: string | null; baselineFinish: string | null; finishVariance: number | null;
  scheduleError: boolean; overdueTasks: number; openRisks: number; highRisks: number; openIssues: number; criticalIssues: number; overdueActions: number;
  milestonesDue: number; milestonesOverdue: number;
}
interface Summary {
  projects: number; active: number; byStatus: Record<string, number>; byHealth: Record<string, number>; averageProgress: number;
  milestonesDue: number; milestonesOverdue: number; openRisks: number; highRisks: number; openIssues: number; criticalIssues: number; overdueActions: number; overdueTasks: number;
  behindSchedule: number; projectsWithoutBaseline: number; scheduleErrors: number;
  managers: { name: string; projects: number }[]; resources: { name: string; tasks: number }[];
}
interface Group { portfolio: string; programs: { program: string; projects: string[]; summary: Summary }[]; summary: Summary }
interface Data {
  generatedAt: string; truncated: boolean; limit: number; summary: Summary; hierarchy: Group[]; projects: Row[];
  options: Record<"customer" | "program" | "portfolio" | "manager" | "status" | "health", string[]>;
}

const FILTERS = [
  ["portfolio", "Portfolio"], ["program", "Program"], ["customer", "Customer"], ["manager", "Project manager"], ["status", "Status"], ["health", "Health"],
] as const;
const HEALTH_COLOR: Record<string, string> = { Green: "#2e7d32", Yellow: "#b28704", Red: "#c62828" };

function Bars({ title, data, colors }: { title: string; data: Record<string, number>; colors?: Record<string, string> }) {
  const entries = Object.entries(data);
  const max = Math.max(1, ...entries.map(([, n]) => n));
  return (
    <figure className="card">
      <figcaption><strong>{title}</strong></figcaption>
      <svg role="img" aria-label={`${title}: ${entries.map(([k, n]) => `${k} ${n}`).join(", ")}`} width="100%" viewBox={`0 0 300 ${entries.length * 22 + 4}`}>
        {entries.map(([k, n], i) => (
          <g key={k} transform={`translate(0 ${i * 22 + 2})`}>
            <text x="0" y="14" fontSize="11" fill="currentColor">{k}</text>
            <rect x="90" y="2" width={(n / max) * 170} height="14" fill={colors?.[k] ?? "#1f5f99"} />
            <text x={94 + (n / max) * 170} y="14" fontSize="11" fill="currentColor">{n}</text>
          </g>
        ))}
      </svg>
    </figure>
  );
}

function Timeline({ rows }: { rows: Row[] }) {
  const dated = rows.filter((r) => r.startDate ?? r.forecastFinish);
  if (!dated.length) return <p>No projects have dates to show on a timeline. Set start and target dates in Initiation.</p>;
  const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
  const spans = dated.map((r) => {
    const s = r.startDate ?? r.forecastFinish!;
    const e = [r.targetDate, r.forecastFinish, s].filter(Boolean).sort().at(-1)!;
    return { r, s, e };
  });
  const min = Math.min(...spans.map((x) => ms(x.s)));
  const max = Math.max(...spans.map((x) => ms(x.e)), min + 86400000);
  const W = 600;
  const px = (d: string) => 160 + ((ms(d) - min) / (max - min)) * (W - 170);
  const today = new Date().toISOString().slice(0, 10);
  return (
    <svg role="img" aria-label="Portfolio timeline" width="100%" viewBox={`0 0 ${W} ${spans.length * 26 + 20}`}>
      {spans.map(({ r, s, e }, i) => (
        <g key={r.id} transform={`translate(0 ${i * 26 + 4})`}>
          <text x="0" y="14" fontSize="11" fill="currentColor">{r.id} {r.name.slice(0, 18)}</text>
          <rect x={px(s)} y="3" width={Math.max(4, px(e) - px(s))} height="14" fill={HEALTH_COLOR[r.health] ?? "#1f5f99"}><title>{`${r.name}: ${s} to ${e}`}</title></rect>
        </g>
      ))}
      {ms(today) >= min && ms(today) <= max && <line x1={px(today)} x2={px(today)} y1="0" y2={spans.length * 26 + 10} stroke="#555" strokeDasharray="3 3"><title>Today</title></line>}
    </svg>
  );
}

export function PortfolioPage() {
  const { select } = useProjects();
  const nav = useNavigate();
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  const [view, setView] = useState("Dashboard");

  const query = useMemo(() => new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString(), [filters]);
  const load = useCallback(() => {
    setErr("");
    api(`/api/portfolio${query ? `?${query}` : ""}`).then(async (r) => {
      if (!r.ok) return setErr(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Unable to load the portfolio.");
      setData(await r.json());
    }).catch(() => setErr("Unable to load the portfolio."));
  }, [query]);
  useEffect(load, [load]);

  const exportCsv = async () => {
    const r = await api(`/api/portfolio/export.csv${query ? `?${query}` : ""}`);
    if (!r.ok) return setErr("Export failed");
    const href = URL.createObjectURL(await r.blob());
    const a = document.createElement("a");
    a.href = href;
    a.download = "portfolio.csv";
    a.click();
    URL.revokeObjectURL(href);
  };
  const open = (id: string, path: string) => { select(id); nav(path); };
  const set = (k: string, v: string) => setFilters((f) => ({ ...f, [k]: v }));
  const rowOf = (id: string) => data?.projects.find((p) => p.id === id);

  return (
    <PageShell title="Portfolio">
      <p>Shows only the projects you are authorized to see. Figures are calculated from each project's schedule and registers when this page loads.</p>
      <div className="toolbar" role="search" aria-label="Portfolio filters">
        <FormField label="Search" id="pf-q"><input id="pf-q" value={filters.q ?? ""} onChange={(e) => set("q", e.target.value)} /></FormField>
        {FILTERS.map(([k, label]) => (
          <FormField key={k} label={label} id={`pf-${k}`}>
            <select id={`pf-${k}`} value={filters[k] ?? ""} onChange={(e) => set(k, e.target.value)}>
              <option value="">All</option>
              {(data?.options[k] ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </FormField>
        ))}
        <FormField label="From" id="pf-from"><input id="pf-from" type="date" value={filters.from ?? ""} onChange={(e) => set("from", e.target.value)} /></FormField>
        <FormField label="To" id="pf-to"><input id="pf-to" type="date" value={filters.to ?? ""} onChange={(e) => set("to", e.target.value)} /></FormField>
        <button onClick={() => setFilters({})}>Clear filters</button>
        <button onClick={exportCsv}>Export CSV</button>
      </div>
      <p className="notice" role="note">Business unit and project type filters are not available: those fields are not recorded yet.</p>
      {err && <p role="alert" className="error">{err}</p>}
      {!data && !err && <p>Loading…</p>}
      {data && (
        <>
          {data.truncated && <p role="alert" className="error">Only the first {data.limit} projects are included.</p>}
          <div role="tablist" aria-label="Portfolio views" className="toolbar">
            {["Dashboard", "Hierarchy", "Projects", "Timeline"].map((t) => <button key={t} role="tab" aria-selected={view === t} onClick={() => setView(t)}>{t}</button>)}
          </div>
          {view === "Dashboard" && (
            <section aria-label="Portfolio dashboard">
              <div className="kanban">
                {([
                  ["Projects", data.summary.projects], ["Active projects", data.summary.active], ["Average progress", `${data.summary.averageProgress}%`],
                  ["Milestones due (30 days)", data.summary.milestonesDue], ["Milestones overdue", data.summary.milestonesOverdue],
                  ["Open risks", data.summary.openRisks], ["High or critical risks", data.summary.highRisks], ["Critical issues", data.summary.criticalIssues],
                  ["Overdue actions", data.summary.overdueActions], ["Behind schedule", data.summary.behindSchedule], ["Without a baseline", data.summary.projectsWithoutBaseline],
                ] as [string, string | number][]).map(([l, v]) => <div key={l} className="card" role="group" aria-label={l}><h3>{l}</h3><p><strong>{v}</strong></p></div>)}
              </div>
              <div className="kanban">
                <Bars title="Projects by status" data={data.summary.byStatus} />
                <Bars title="Projects by health" data={data.summary.byHealth} colors={HEALTH_COLOR} />
              </div>
              <div className="kanban">
                <div className="card"><h3>Project managers</h3><ul>{data.summary.managers.map((m) => <li key={m.name}>{m.name}: {m.projects} project(s)</li>)}</ul></div>
                <div className="card"><h3>Resource assignments (tasks)</h3>{data.summary.resources.length ? <ul>{data.summary.resources.slice(0, 15).map((m) => <li key={m.name}>{m.name}: {m.tasks}</li>)}</ul> : <p>No tasks have assignees.</p>}</div>
              </div>
              {data.summary.scheduleErrors > 0 && <p role="alert" className="error">{data.summary.scheduleErrors} project(s) have schedule errors; their schedule figures are zero or blank.</p>}
            </section>
          )}
          {view === "Hierarchy" && (
            <section aria-label="Portfolio hierarchy">
              {data.hierarchy.length === 0 && <p>No projects match.</p>}
              {data.hierarchy.map((g) => (
                <details key={g.portfolio} open>
                  <summary>Portfolio: {g.portfolio} ({g.summary.projects} project(s), {g.summary.openRisks} open risks, {g.summary.milestonesOverdue} overdue milestones)</summary>
                  {g.programs.map((pg) => (
                    <details key={pg.program} open style={{ marginLeft: "1rem" }}>
                      <summary>Program: {pg.program} ({pg.summary.projects})</summary>
                      <ul>
                        {pg.projects.map((id) => {
                          const r = rowOf(id)!;
                          return (
                            <li key={id}>
                              {r.id} · {r.name} — {r.status}, {r.health}{" "}
                              <button onClick={() => open(id, "/project-schedule")} aria-label={`Open schedule for ${r.id}`}>Schedule</button>
                              <button onClick={() => open(id, "/execution")} aria-label={`Open registers for ${r.id}`}>Registers</button>
                            </li>
                          );
                        })}
                      </ul>
                    </details>
                  ))}
                </details>
              ))}
            </section>
          )}
          {view === "Projects" && (
            <table className="grid" aria-label="Projects table">
              <thead><tr><th>Project</th><th>Manager</th><th>Status</th><th>Health</th><th>Progress</th><th>Forecast finish</th><th>Variance (days)</th><th>Overdue tasks</th><th>Risks (high)</th><th>Issues (critical)</th><th>Milestones due / overdue</th></tr></thead>
              <tbody>
                {data.projects.map((r) => (
                  <tr key={r.id} className={r.health === "Red" ? "critical" : undefined}>
                    <td>{r.id} · {r.name}</td><td>{r.manager}</td><td>{r.status}</td><td>{r.health}</td><td>{r.progress}%</td>
                    <td>{r.scheduleError ? "Schedule error" : r.forecastFinish ?? "—"}</td><td>{r.finishVariance ?? "—"}</td><td>{r.overdueTasks}</td>
                    <td>{r.openRisks} ({r.highRisks})</td><td>{r.openIssues} ({r.criticalIssues})</td><td>{r.milestonesDue} / {r.milestonesOverdue}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {view === "Timeline" && <section aria-label="Portfolio timeline"><p>Bars run from start to the later of target and forecast finish; colour shows health; the dashed line is today.</p><Timeline rows={data.projects} /></section>}
        </>
      )}
    </PageShell>
  );
}
