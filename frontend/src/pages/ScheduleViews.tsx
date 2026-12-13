import { useEffect, useMemo, useState } from "react";
import { api } from "../context/AuthContext";
import { useProjects } from "../context/ProjectContext";

export interface Computed {
  wbs: string; level: number; isParent: boolean; start: string; finish: string; duration: number; percent: number;
  totalFloat: number | null; critical: boolean; baselineStart: string | null; baselineFinish: string | null;
  finishVariance: number | null; status: string; overdue: boolean;
}
export interface Dep { predecessor: number; type: "FS" | "SS" | "FF" | "SF"; lag: number }
export interface Task {
  no: number; parentNo: number | null; name: string; duration: number; start: string | null; mode: "auto" | "manual";
  milestone: boolean; percent: number; priority: string; assigned: string; predecessors: string; successors: number[];
  actualStart: string | null; actualFinish: string | null; deps: Dep[]; computed: Computed | null;
}
export interface Health {
  total: number; completed: number; inProgress: number; notStarted: number; overdue: number; critical: number;
  unassigned: number; projectStart: string | null; projectFinish: string | null; finishVariance: number | null;
}
export interface Schedule {
  projectStart: string; calendar: { workdays: number[]; holidays: string[] }; tasks: Task[]; errors: { message: string }[];
  health: Health | null; baselineVersion: number | null;
}
export type Edit = (no: number, patch: object) => Promise<boolean>;

const DAY = 86400000;
export const dn = (s: string) => Math.round(Date.parse(`${s}T00:00:00Z`) / DAY);
export const ds = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);
export const todayStr = () => new Date().toISOString().slice(0, 10);
const byWbs = (a: Task, b: Task) => {
  const k = (t: Task) => (t.computed?.wbs ?? "").split(".").map((n) => n.padStart(6, "0")).join(".");
  return k(a).localeCompare(k(b));
};
export const sortedTasks = (tasks: Task[]) => [...tasks].filter((t) => t.computed).sort(byWbs);

export type Zoom = "day" | "week" | "month" | "quarter";
export const ZOOMS: Zoom[] = ["day", "week", "month", "quarter"];
// Pixels per calendar day for each zoom level.
const PPD: Record<Zoom, number> = { day: 24, week: 8, month: 3, quarter: 1 };
const ROW = 26;
const LABEL_W = 230;
const HEAD = 40;

function ticks(min: number, max: number, zoom: Zoom) {
  const out: { n: number; label: string; major: string }[] = [];
  for (let n = min; n <= max; n++) {
    const d = new Date(n * DAY);
    const dom = d.getUTCDate(), mon = d.getUTCMonth(), dow = d.getUTCDay();
    const month = ds(n).slice(0, 7);
    if (zoom === "day") out.push({ n, label: String(dom), major: dom === 1 || n === min ? month : "" });
    else if (zoom === "week" && (dow === 1 || n === min)) out.push({ n, label: ds(n).slice(5), major: dom <= 7 ? month : "" });
    else if (zoom === "month" && (dom === 1 || n === min)) out.push({ n, label: month, major: mon === 0 ? month.slice(0, 4) : "" });
    else if (zoom === "quarter" && ((dom === 1 && mon % 3 === 0) || n === min)) out.push({ n, label: `${d.getUTCFullYear()} Q${Math.floor(mon / 3) + 1}`, major: "" });
  }
  return out;
}

export function GanttView({ data, edit, canWrite }: { data: Schedule; edit: Edit; canWrite: boolean }) {
  const [zoom, setZoom] = useState<Zoom>("week");
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [sel, setSel] = useState<number | null>(null);
  const all = useMemo(() => sortedTasks(data.tasks), [data.tasks]);
  const byNo = useMemo(() => new Map(all.map((t) => [t.no, t])), [all]);
  const rows = useMemo(() => all.filter((t) => {
    for (let p = t.parentNo; p !== null; p = byNo.get(p)?.parentNo ?? null) if (collapsed.has(p)) return false;
    return true;
  }), [all, byNo, collapsed]);

  if (all.length === 0) return <p>No tasks to chart.</p>;
  const ppd = PPD[zoom];
  const today = dn(todayStr());
  const starts = all.flatMap((t) => [dn(t.computed!.start), t.computed!.baselineStart ? dn(t.computed!.baselineStart) : Infinity]);
  const ends = all.flatMap((t) => [dn(t.computed!.finish), t.computed!.baselineFinish ? dn(t.computed!.baselineFinish) : -Infinity]);
  const min = Math.min(...starts, today) - 3;
  const max = Math.max(...ends, today) + 5;
  const width = (max - min + 1) * ppd;
  const x = (n: number) => LABEL_W + (n - min) * ppd;
  const y = (i: number) => HEAD + i * ROW;
  const index = new Map(rows.map((t, i) => [t.no, i]));
  const forecast = data.health?.projectFinish ?? null;
  const selected = sel === null ? null : byNo.get(sel) ?? null;

  const links = rows.flatMap((t) =>
    t.deps.map((d) => {
      const p = byNo.get(d.predecessor);
      if (!p || !index.has(p.no) || !index.has(t.no)) return null;
      const fromEnd = d.type === "FS" || d.type === "FF";
      const toStart = d.type === "FS" || d.type === "SS";
      const x1 = fromEnd ? x(dn(p.computed!.finish) + 1) : x(dn(p.computed!.start));
      const x2 = toStart ? x(dn(t.computed!.start)) : x(dn(t.computed!.finish) + 1);
      const y1 = y(index.get(p.no)!) + ROW / 2, y2 = y(index.get(t.no)!) + ROW / 2;
      const mid = fromEnd ? x1 + 6 : x1 - 6;
      return { key: `${p.no}-${t.no}`, d: `M${x1},${y1} H${mid} V${y2} H${x2}`, critical: p.computed!.critical && t.computed!.critical, label: `${p.no} ${d.type} ${t.no}` };
    }),
  ).filter(Boolean) as { key: string; d: string; critical: boolean; label: string }[];

  return (
    <section aria-label="Gantt chart">
      <div className="toolbar" role="group" aria-label="Zoom">
        {ZOOMS.map((z) => (
          <button key={z} aria-pressed={zoom === z} onClick={() => setZoom(z)}>{z[0].toUpperCase() + z.slice(1)}</button>
        ))}
        <span>Legend: red = critical, blue = other, dark fill = progress, grey = baseline, dashed = today / forecast finish.</span>
      </div>
      <div style={{ overflow: "auto", maxHeight: "32rem", border: "1px solid #ccc" }}>
        <svg role="img" aria-label="Gantt chart" width={LABEL_W + width} height={HEAD + rows.length * ROW + 8} data-zoom={zoom}>
          <rect x={0} y={0} width={LABEL_W + width} height={HEAD} fill="#f3f3f3" />
          {ticks(min, max, zoom).map((t) => (
            <g key={t.n}>
              <line x1={x(t.n)} x2={x(t.n)} y1={t.major ? 0 : 18} y2={HEAD + rows.length * ROW} stroke="#e2e2e2" />
              {t.major && <text x={x(t.n) + 2} y={13} fontSize={10} fontWeight="bold">{t.major}</text>}
              <text x={x(t.n) + 2} y={32} fontSize={10}>{t.label}</text>
            </g>
          ))}
          {rows.map((t, i) => {
            const c = t.computed!;
            const x1 = x(dn(c.start)), w = Math.max((dn(c.finish) - dn(c.start) + 1) * ppd, 2);
            const cy = y(i) + ROW / 2;
            const color = c.critical ? "#c62828" : "#1e5fa8";
            return (
              <g key={t.no} data-task={t.no} data-critical={c.critical ? "true" : "false"}>
                {i % 2 === 1 && <rect x={0} y={y(i)} width={LABEL_W + width} height={ROW} fill="#fafafa" />}
                <text x={6 + c.level * 12} y={cy + 4} fontSize={12} fontWeight={c.isParent ? "bold" : "normal"}
                  style={{ cursor: c.isParent ? "pointer" : "default" }}
                  onClick={() => c.isParent && setCollapsed((s) => { const n = new Set(s); if (n.has(t.no)) n.delete(t.no); else n.add(t.no); return n; })}>
                  {c.isParent ? (collapsed.has(t.no) ? "▸ " : "▾ ") : ""}{t.name.length > 28 ? `${t.name.slice(0, 27)}…` : t.name}
                </text>
                {c.baselineStart && c.baselineFinish && (
                  <rect data-baseline="true" x={x(dn(c.baselineStart))} y={y(i) + ROW - 7} width={(dn(c.baselineFinish) - dn(c.baselineStart) + 1) * ppd} height={4} fill="#9e9e9e" />
                )}
                {t.milestone ? (
                  <polygon data-milestone="true" aria-label={`Milestone ${t.name}`} points={`${x1 + ppd / 2},${cy - 8} ${x1 + ppd / 2 + 8},${cy} ${x1 + ppd / 2},${cy + 8} ${x1 + ppd / 2 - 8},${cy}`} fill={color} onClick={() => setSel(t.no)} style={{ cursor: "pointer" }} />
                ) : c.isParent ? (
                  <rect data-bar="summary" x={x1} y={cy - 4} width={w} height={8} fill="#333" />
                ) : (
                  <g onClick={() => setSel(t.no)} style={{ cursor: "pointer" }}>
                    <rect data-bar="task" aria-label={`Bar ${t.name}`} x={x1} y={cy - 8} width={w} height={14} rx={2} fill={color} fillOpacity={0.45} stroke={sel === t.no ? "#000" : color} />
                    <rect data-progress="true" x={x1} y={cy - 8} width={(w * c.percent) / 100} height={14} rx={2} fill={color} />
                  </g>
                )}
              </g>
            );
          })}
          {links.map((l) => (
            <path key={l.key} data-link={l.label} d={l.d} fill="none" stroke={l.critical ? "#c62828" : "#666"} strokeWidth={1} />
          ))}
          <line data-today="true" x1={x(today)} x2={x(today)} y1={HEAD} y2={HEAD + rows.length * ROW} stroke="#2e7d32" strokeDasharray="4 3" />
          <text x={x(today) + 2} y={HEAD + 10} fontSize={10} fill="#2e7d32">Today</text>
          {forecast && (
            <g data-forecast="true">
              <line x1={x(dn(forecast) + 1)} x2={x(dn(forecast) + 1)} y1={HEAD} y2={HEAD + rows.length * ROW} stroke="#6a1b9a" strokeDasharray="2 3" />
              <text x={x(dn(forecast) + 1) + 2} y={HEAD + 22} fontSize={10} fill="#6a1b9a">Forecast finish</text>
            </g>
          )}
        </svg>
      </div>
      <p>Forecast finish: {forecast ?? "—"}. Select a bar or milestone to edit it; edits use the same API and engine as the grid, then the chart recalculates. Dragging bars is not supported.</p>
      {selected && (
        <GanttEditor key={selected.no} task={selected} edit={edit} canWrite={canWrite} onClose={() => setSel(null)} />
      )}
    </section>
  );
}

function GanttEditor({ task, edit, canWrite, onClose }: { task: Task; edit: Edit; canWrite: boolean; onClose: () => void }) {
  const [dur, setDur] = useState(String(task.duration));
  const [pct, setPct] = useState(String(task.percent));
  const [start, setStart] = useState(task.start ?? "");
  const [pred, setPred] = useState(task.predecessors);
  const apply = () => {
    const patch: Record<string, unknown> = { percent: Number(pct), predecessors: pred };
    if (!task.milestone) patch.duration = Number(dur);
    if (start !== (task.start ?? "")) patch.start = start || null;
    return edit(task.no, patch);
  };
  return (
    <fieldset aria-label={`Edit task ${task.no}`}>
      <legend>Task {task.no}: {task.name}</legend>
      {!task.milestone && <label>Duration (working days) <input aria-label="Gantt duration" type="number" value={dur} disabled={!canWrite} onChange={(e) => setDur(e.target.value)} /></label>}{" "}
      <label>% complete <input aria-label="Gantt percent" type="number" value={pct} disabled={!canWrite} onChange={(e) => setPct(e.target.value)} /></label>{" "}
      <label>Start (no earlier than) <input aria-label="Gantt start" type="date" value={start} disabled={!canWrite} onChange={(e) => setStart(e.target.value)} /></label>{" "}
      <label>Predecessors <input aria-label="Gantt predecessors" value={pred} disabled={!canWrite} onChange={(e) => setPred(e.target.value)} /></label>{" "}
      {canWrite && <button onClick={apply}>Apply</button>} <button onClick={onClose}>Close</button>
    </fieldset>
  );
}

export function CalendarView({ data }: { data: Schedule }) {
  const first = data.health?.projectStart ?? data.projectStart;
  const [month, setMonth] = useState(first.slice(0, 7));
  const tasks = useMemo(() => sortedTasks(data.tasks).filter((t) => !t.computed!.isParent), [data.tasks]);
  const [y, m] = month.split("-").map(Number);
  const startN = dn(`${month}-01`);
  const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = new Date(startN * DAY).getUTCDay();
  const shift = (d: number) => { const n = new Date(Date.UTC(y, m - 1 + d, 1)); setMonth(n.toISOString().slice(0, 7)); };
  const holidays = new Set(data.calendar.holidays);
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: dim }, (_, i) => startN + i)];
  return (
    <section aria-label="Calendar view">
      <div className="toolbar">
        <button onClick={() => shift(-1)}>Previous month</button>
        <strong aria-live="polite">{month}</strong>
        <button onClick={() => shift(1)}>Next month</button>
      </div>
      <div className="cal-grid" role="grid" aria-label={`Tasks in ${month}`}>
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => <div key={d} role="columnheader" className="cal-head">{d}</div>)}
        {cells.map((n, i) => {
          if (n === null) return <div key={`e${i}`} className="cal-cell empty" />;
          const day = ds(n);
          const off = !data.calendar.workdays.includes(new Date(n * DAY).getUTCDay()) || holidays.has(day);
          const active = tasks.filter((t) => t.computed!.start <= day && day <= t.computed!.finish);
          return (
            <div key={n} role="gridcell" aria-label={day} className={`cal-cell${off ? " off" : ""}`} data-day={day}>
              <div className="cal-day">{Number(day.slice(8))}{holidays.has(day) && " (holiday)"}</div>
              {active.slice(0, 3).map((t) => (
                <div key={t.no} className={`cal-task${t.computed!.critical ? " critical" : ""}`}>{t.milestone ? "◆ " : ""}{t.name}</div>
              ))}
              {active.length > 3 && <div className="cal-more">+{active.length - 3} more</div>}
            </div>
          );
        })}
      </div>
      <p>Shaded days are non-working (weekend setting or holiday). Tasks appear on every calendar day between start and finish.</p>
    </section>
  );
}

export function MilestoneView({ data }: { data: Schedule }) {
  const today = dn(todayStr());
  const ms = sortedTasks(data.tasks).filter((t) => t.milestone).sort((a, b) => a.computed!.start.localeCompare(b.computed!.start));
  return (
    <section aria-label="Milestones">
      {ms.length === 0 ? <p>No milestones. Mark a task as a milestone in the grid.</p> : (
        <table className="grid" aria-label="Milestone list">
          <thead><tr><th>ID</th><th>Milestone</th><th>Date</th><th>Days from today</th><th>Status</th><th>Baseline</th><th>Var (d)</th></tr></thead>
          <tbody>
            {ms.map((t) => (
              <tr key={t.no}>
                <td>{t.no}</td><td>{t.name}</td><td>{t.computed!.start}</td><td>{dn(t.computed!.start) - today}</td>
                <td>{t.computed!.overdue ? "Overdue" : t.computed!.status}</td><td>{t.computed!.baselineFinish ?? ""}</td><td>{t.computed!.finishVariance ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p>Schedule milestones are the same task records the Execution module will use (Phase 6).</p>
    </section>
  );
}

const LANES = ["Not Started", "In Progress", "Completed"] as const;
export function KanbanView({ data, edit, canWrite }: { data: Schedule; edit: Edit; canWrite: boolean }) {
  const leaves = sortedTasks(data.tasks).filter((t) => !t.computed!.isParent);
  // Moving a card only sets % complete (0, 1 or 100); the grid is where real progress is recorded.
  const move = (t: Task, lane: (typeof LANES)[number]) => edit(t.no, { percent: lane === "Not Started" ? 0 : lane === "Completed" ? 100 : 1 });
  return (
    <section aria-label="Kanban board">
      <p className="notice" role="note">Status is derived from % complete. Moving a card sets % complete to 0 (Not Started), 1 (In Progress) or 100 (Completed); refine it in the grid.</p>
      <div className="kanban">
        {LANES.map((lane) => {
          const cards = leaves.filter((t) => t.computed!.status === lane);
          return (
            <div key={lane} role="group" aria-label={lane} className="lane">
              <h3>{lane} ({cards.length})</h3>
              {cards.map((t) => (
                <div key={t.no} className={`card${t.computed!.critical ? " critical" : ""}`}>
                  <strong>{t.no}. {t.name}</strong>
                  <div>{t.computed!.start} → {t.computed!.finish} · {t.computed!.percent}%</div>
                  <div>{t.assigned || "Unassigned"} · {t.priority}{t.computed!.overdue && " · Overdue"}</div>
                  {canWrite && (
                    <div>{LANES.filter((l) => l !== lane).map((l) => <button key={l} aria-label={`Move task ${t.no} to ${l}`} onClick={() => move(t, l)}>→ {l}</button>)}</div>
                  )}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function CriticalPathView({ data }: { data: Schedule }) {
  const crit = sortedTasks(data.tasks).filter((t) => t.computed!.critical && !t.computed!.isParent)
    .sort((a, b) => a.computed!.start.localeCompare(b.computed!.start) || a.no - b.no);
  return (
    <section aria-label="Critical path">
      <p>Critical tasks have total float of zero or less ({crit.length} of {data.health?.total ?? 0}). Project finish: {data.health?.projectFinish ?? "—"}.</p>
      {crit.length === 0 ? <p>No critical tasks.</p> : (
        <table className="grid" aria-label="Critical task list">
          <thead><tr><th>Order</th><th>ID</th><th>Task</th><th>Start</th><th>Finish</th><th>Duration</th><th>Predecessors</th><th>Float</th></tr></thead>
          <tbody>
            {crit.map((t, i) => (
              <tr key={t.no} className="critical"><td>{i + 1}</td><td>{t.no}</td><td>{t.name}</td><td>{t.computed!.start}</td><td>{t.computed!.finish}</td><td>{t.computed!.duration}</td><td>{t.predecessors}</td><td>{t.computed!.totalFloat}</td></tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

interface Row { id: string; name: string; start: string; finish: string; critical: number; variance: number | null }
export function PortfolioTimelineView() {
  const { projects } = useProjects();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [skipped, setSkipped] = useState(0);
  useEffect(() => {
    let live = true;
    (async () => {
      let skip = 0;
      const out: Row[] = [];
      for (const p of projects.slice(0, 50)) {
        try {
          const r = await api(`/api/projects/${p.id}/schedule`);
          const s: Schedule | null = r.ok ? await r.json() : null;
          const h = s?.health;
          if (h?.projectStart && h.projectFinish) out.push({ id: p.id, name: p.name, start: h.projectStart, finish: h.projectFinish, critical: h.critical, variance: h.finishVariance });
          else skip++;
        } catch { skip++; }
      }
      if (live) { setRows(out); setSkipped(skip); }
    })();
    return () => { live = false; };
  }, [projects]);
  if (!rows) return <p>Loading portfolio timeline…</p>;
  if (rows.length === 0) return <p>No projects with a schedule yet. {skipped > 0 && `${skipped} project(s) have no tasks or are not readable.`}</p>;
  const min = Math.min(...rows.map((r) => dn(r.start))), max = Math.max(...rows.map((r) => dn(r.finish)));
  const span = Math.max(max - min + 1, 1);
  return (
    <section aria-label="Portfolio timeline">
      <ul className="portfolio-tl">
        {rows.map((r) => (
          <li key={r.id}>
            <span className="pt-name">{r.id} · {r.name}</span>
            <span className="pt-track">
              <span data-project-bar={r.id} className="pt-bar" style={{ left: `${((dn(r.start) - min) / span) * 100}%`, width: `${Math.max(((dn(r.finish) - dn(r.start) + 1) / span) * 100, 1)}%` }} />
            </span>
            <span className="pt-dates">{r.start} → {r.finish}{r.variance !== null && ` (${r.variance > 0 ? "+" : ""}${r.variance}d vs baseline)`}</span>
          </li>
        ))}
      </ul>
      <p>Shows only projects you can read that have scheduled tasks ({skipped} without). Dates come from each project's own schedule engine run.</p>
    </section>
  );
}
