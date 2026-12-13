import { useMemo, useRef, useState } from "react";
import { dn, ds, sortedTasks, todayStr, ZOOMS, type Edit, type Schedule, type Task, type Zoom } from "./ScheduleViews";

const DAY = 86400000;
const ROW = 30;
const HEAD = 44;
const PPD: Record<Zoom, number> = { day: 24, week: 9, month: 3, quarter: 1 };

type ColKey = "wbs" | "name" | "dur" | "start" | "finish" | "pred" | "pct" | "who" | "float";
const COLS: { k: ColKey; label: string; w: number }[] = [
  { k: "wbs", label: "WBS", w: 56 }, { k: "name", label: "Task", w: 260 }, { k: "dur", label: "Dur (d)", w: 70 },
  { k: "start", label: "Start", w: 128 }, { k: "finish", label: "Finish", w: 104 }, { k: "pred", label: "Predecessors", w: 112 },
  { k: "pct", label: "%", w: 64 }, { k: "who", label: "Assigned", w: 120 }, { k: "float", label: "Float", w: 72 },
];

function SCell({ col, value, label, onCommit, disabled, type = "text" }: { col: string; value: string | number; label: string; onCommit: (v: string) => void; disabled?: boolean; type?: string }) {
  const [v, setV] = useState(String(value));
  const [prev, setPrev] = useState(String(value));
  if (String(value) !== prev) { setPrev(String(value)); setV(String(value)); }
  const move = (el: HTMLElement, delta: number) => {
    const all = Array.from(document.querySelectorAll<HTMLInputElement>(`input[data-col="${col}"]:not(:disabled)`));
    all[all.indexOf(el as HTMLInputElement) + delta]?.focus();
  };
  return (
    <input
      data-col={col} aria-label={label} type={type} value={v} disabled={disabled}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => { if (v !== String(value)) onCommit(v); }}
      onKeyDown={(e) => {
        const el = e.currentTarget;
        if (e.key === "Escape") { setV(String(value)); el.blur(); }
        else if (e.key === "Enter" || e.key === "ArrowDown") { e.preventDefault(); move(el, 1); if (e.key === "Enter") el.blur(); }
        else if (e.key === "ArrowUp") { e.preventDefault(); move(el, -1); }
      }}
    />
  );
}

const barColor = (t: Task) => {
  const c = t.computed!;
  if (c.percent >= 100) return "#2e7d32";
  if (c.overdue) return "#ef6c00";
  if (c.critical) return "#c62828";
  if (c.percent > 0) return "#1e5fa8";
  return "#5b8fd0";
};

function ticks(min: number, max: number, zoom: Zoom) {
  const out: { n: number; label: string; major: string }[] = [];
  for (let n = min; n <= max; n++) {
    const d = new Date(n * DAY);
    const dom = d.getUTCDate(), mon = d.getUTCMonth(), dow = d.getUTCDay();
    const month = ds(n).slice(0, 7);
    if (zoom === "day") out.push({ n, label: String(dom), major: dom === 1 || n === min ? month : "" });
    else if (zoom === "week" && (dow === 1 || n === min)) out.push({ n, label: ds(n).slice(5), major: dom <= 7 || n === min ? month : "" });
    else if (zoom === "month" && (dom === 1 || n === min)) out.push({ n, label: month.slice(5) || month, major: mon === 0 || n === min ? month.slice(0, 4) : "" });
    else if (zoom === "quarter" && ((dom === 1 && mon % 3 === 0) || n === min)) out.push({ n, label: `Q${Math.floor(mon / 3) + 1}`, major: String(d.getUTCFullYear()) });
  }
  return out;
}

export function ScheduleSplit({ data, edit, act, canWrite }: { data: Schedule; edit: Edit; act: (path: string, method: string, body?: unknown) => Promise<boolean>; canWrite: boolean }) {
  const [widths, setWidths] = useState<Record<ColKey, number>>(() => Object.fromEntries(COLS.map((c) => [c.k, c.w])) as Record<ColKey, number>);
  const [leftW, setLeftW] = useState(540);
  const [zoom, setZoom] = useState<Zoom>("day");
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [sel, setSel] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ no: number; mode: "move" | "resize"; dx: number } | null>(null);
  const [linking, setLinking] = useState<{ from: number; x1: number; y1: number; x2: number; y2: number } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const leftRef = useRef<HTMLDivElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);

  const all = useMemo(() => sortedTasks(data.tasks), [data.tasks]);
  const byNo = useMemo(() => new Map(all.map((t) => [t.no, t])), [all]);
  const rows = useMemo(() => all.filter((t) => {
    for (let p = t.parentNo; p !== null; p = byNo.get(p)?.parentNo ?? null) if (collapsed.has(p)) return false;
    return true;
  }), [all, byNo, collapsed]);

  if (all.length === 0) {
    return canWrite
      ? <p>No tasks yet. <button onClick={() => act("/tasks", "POST", { name: "New task" })}>Add task</button></p>
      : <p>No tasks yet.</p>;
  }

  const ppd = PPD[zoom];
  const today = dn(todayStr());
  const min = Math.min(...all.map((t) => dn(t.computed!.start)), today) - 3;
  const max = Math.max(...all.map((t) => dn(t.computed!.finish)), today) + 10;
  const width = Math.max((max - min + 1) * ppd, 900);
  const x = (n: number) => (n - min) * ppd;
  const bodyH = rows.length * ROW;
  const index = new Map(rows.map((t, i) => [t.no, i]));
  const tableW = COLS.reduce((s, c) => s + widths[c.k], 0);
  const selTask = sel === null ? null : byNo.get(sel) ?? null;

  const syncScroll = (from: HTMLDivElement | null, to: HTMLDivElement | null) => {
    if (from && to && to.scrollTop !== from.scrollTop) to.scrollTop = from.scrollTop;
  };

  const startResize = (k: ColKey) => (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX, w0 = widths[k];
    el.onpointermove = (ev) => setWidths((w) => ({ ...w, [k]: Math.max(40, w0 + ev.clientX - x0) }));
    el.onpointerup = () => { el.onpointermove = null; el.onpointerup = null; };
  };

  const startSplit = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX, w0 = leftW;
    el.onpointermove = (ev) => setLeftW(Math.min(Math.max(240, w0 + ev.clientX - x0), 1400));
    el.onpointerup = () => { el.onpointermove = null; el.onpointerup = null; };
  };

  const workingDays = (startN: number, endN: number) => {
    let n = 0;
    for (let d = startN; d <= endN; d++) {
      if (data.calendar.workdays.includes(new Date(d * DAY).getUTCDay()) && !data.calendar.holidays.includes(ds(d))) n++;
    }
    return Math.max(n, 1);
  };

  const beginDrag = (t: Task, mode: "move" | "resize") => (e: React.PointerEvent<SVGElement>) => {
    setSel(t.no);
    if (!canWrite) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    let dx = 0;
    el.onpointermove = (ev) => { dx = ev.clientX - x0; setDrag({ no: t.no, mode, dx }); };
    el.onpointerup = async () => {
      el.onpointermove = null; el.onpointerup = null;
      setDrag(null);
      const days = Math.round(dx / ppd);
      if (days === 0) return;
      const c = t.computed!;
      if (mode === "move") await edit(t.no, { start: ds(dn(c.start) + days) });
      else await edit(t.no, { duration: workingDays(dn(c.start), dn(c.finish) + days) });
    };
  };

  const beginLink = (t: Task, x1: number, y1: number) => (e: React.PointerEvent<SVGElement>) => {
    setSel(t.no);
    if (!canWrite) return;
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const box = () => svgRef.current!.getBoundingClientRect();
    el.onpointermove = (ev) => setLinking({ from: t.no, x1, y1, x2: ev.clientX - box().left, y2: ev.clientY - box().top });
    el.onpointerup = async (ev) => {
      el.onpointermove = null; el.onpointerup = null;
      setLinking(null);
      const hit = document.elementFromPoint(ev.clientX, ev.clientY)?.closest("[data-task]");
      const target = hit ? byNo.get(Number(hit.getAttribute("data-task"))) : undefined;
      if (!target || target.no === t.no) return;
      const existing = target.predecessors.split(",").map((s) => s.trim()).filter(Boolean);
      if (existing.some((p) => Number.parseInt(p, 10) === t.no)) return;
      await edit(target.no, { predecessors: [...existing, String(t.no)].join(", ") });
    };
  };

  const links = rows.flatMap((t) => t.deps.map((d) => {
    const p = byNo.get(d.predecessor);
    if (!p || !index.has(p.no) || !index.has(t.no)) return null;
    const fromEnd = d.type === "FS" || d.type === "FF";
    const toStart = d.type === "FS" || d.type === "SS";
    const x1 = fromEnd ? x(dn(p.computed!.finish) + 1) : x(dn(p.computed!.start));
    const x2 = toStart ? x(dn(t.computed!.start)) : x(dn(t.computed!.finish) + 1);
    const y1 = index.get(p.no)! * ROW + ROW / 2, y2 = index.get(t.no)! * ROW + ROW / 2;
    const out = fromEnd ? x1 + 8 : x1 - 8;
    const path = x2 >= out && fromEnd && toStart ? `M${x1},${y1} H${out} V${y2} H${x2}` : `M${x1},${y1} H${out} V${y2 + (y2 > y1 ? -ROW / 2 + 3 : ROW / 2 - 3)} H${x2 - 8} V${y2} H${x2}`;
    return { key: `${p.no}-${t.no}-${d.type}`, path, critical: p.computed!.critical && t.computed!.critical, label: `${p.no} ${d.type} ${t.no}` };
  })).filter(Boolean) as { key: string; path: string; critical: boolean; label: string }[];

  const tk = ticks(min, max, zoom);
  const toggle = (no: number) => setCollapsed((s) => { const n = new Set(s); if (n.has(no)) n.delete(no); else n.add(no); return n; });
  const n = (s: string) => (s.trim() === "" || Number.isNaN(Number(s)) ? NaN : Number(s));
  const stickyLeft = (k: ColKey) => (k === "wbs" ? 0 : k === "name" ? widths.wbs : undefined);

  return (
    <section aria-label="Grid and Gantt" className="split-wrap">
      <div className="toolbar" role="toolbar" aria-label="Split view tools">
        {canWrite && <button onClick={() => act("/tasks", "POST", selTask ? { name: "New task", afterNo: selTask.no } : { name: "New task" })}>＋ Add task</button>}
        {canWrite && <button disabled={!selTask} onClick={() => selTask && act(`/tasks/${selTask.no}/indent`, "POST")}>Indent →</button>}
        {canWrite && <button disabled={!selTask} onClick={() => selTask && act(`/tasks/${selTask.no}/outdent`, "POST")}>← Outdent</button>}
        {canWrite && <button disabled={!selTask} onClick={() => selTask && act(`/tasks/${selTask.no}/move-up`, "POST")}>↑ Up</button>}
        {canWrite && <button disabled={!selTask} onClick={() => selTask && act(`/tasks/${selTask.no}/move-down`, "POST")}>↓ Down</button>}
        {canWrite && <button disabled={!selTask} onClick={() => { if (selTask && window.confirm(`Delete "${selTask.name}"${selTask.computed?.isParent ? " and all its sub-tasks" : ""}?`)) { act(`/tasks/${selTask.no}`, "DELETE"); setSel(null); } }}>Delete</button>}
        <span role="group" aria-label="Zoom">
          {ZOOMS.map((z) => <button key={z} aria-pressed={zoom === z} onClick={() => setZoom(z)}>{z[0].toUpperCase() + z.slice(1)}</button>)}
        </span>
        <span className="split-legend">
          <i style={{ background: "#c62828" }} /> critical <i style={{ background: "#ef6c00" }} /> overdue <i style={{ background: "#1e5fa8" }} /> in progress <i style={{ background: "#5b8fd0" }} /> not started <i style={{ background: "#2e7d32" }} /> complete
        </span>
      </div>
      <p className="split-help">
        Click a row to select it. Type in a cell and press Enter (or ↑/↓) to move through the column. Drag a bar to change its start; drag its right edge to change its duration; drag the small circle at the end of a bar onto another bar to make it a predecessor.
        Drag a column border to resize it, and the bar between the panes to resize the grid. Task, WBS and header stay in view while scrolling.
      </p>
      <div className="split">
        <div className="split-left" ref={leftRef} style={{ width: leftW }} onScroll={() => syncScroll(leftRef.current, rightRef.current)}>
          <table className="split-grid" aria-label="Schedule grid and Gantt: task table" style={{ width: tableW }}>
            <colgroup>{COLS.map((c) => <col key={c.k} style={{ width: widths[c.k] }} />)}</colgroup>
            <thead>
              <tr>
                {COLS.map((c) => (
                  <th key={c.k} className={c.k === "wbs" || c.k === "name" ? "sticky" : undefined} style={{ left: stickyLeft(c.k) }}>
                    {c.label}
                    <div className="col-resizer" role="separator" aria-label={`Resize ${c.label} column`} onPointerDown={startResize(c.k)} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((t, i) => {
                const c = t.computed!;
                const dis = !canWrite;
                const cls = [i % 2 ? "even" : "", c.isParent ? "summary" : "", sel === t.no ? "sel" : "", c.critical ? "crit" : ""].join(" ");
                return (
                  <tr key={t.no} className={cls} data-task={t.no} onClick={() => setSel(t.no)}>
                    <td className="sticky" style={{ left: 0 }}>{c.wbs}</td>
                    <td className="sticky name" style={{ left: widths.wbs, paddingLeft: `${c.level * 16 + 4}px` }}>
                      <span className="twisty">
                        {c.isParent ? (
                          <button aria-label={`${collapsed.has(t.no) ? "Expand" : "Collapse"} ${t.name}`} onClick={(e) => { e.stopPropagation(); toggle(t.no); }}>{collapsed.has(t.no) ? "▸" : "▾"}</button>
                        ) : null}
                      </span>
                      <SCell col="name" label={`Name of task ${t.no}`} value={t.name} disabled={dis} onCommit={(v) => edit(t.no, { name: v })} />
                    </td>
                    <td>
                      {c.isParent || t.milestone ? c.duration : (
                        <SCell col="dur" type="number" label={`Duration of task ${t.no}`} value={t.duration} disabled={dis}
                          onCommit={(v) => { const x = n(v); if (!Number.isNaN(x)) edit(t.no, { duration: x }); }} />
                      )}
                    </td>
                    <td>
                      {c.isParent ? c.start : (
                        <SCell col="start" type="date" label={`Start of task ${t.no}`} value={t.mode === "manual" ? t.start ?? "" : c.start} disabled={dis} onCommit={(v) => edit(t.no, { start: v || null })} />
                      )}
                    </td>
                    <td>{c.finish}</td>
                    <td>{c.isParent ? "" : <SCell col="pred" label={`Predecessors of task ${t.no}`} value={t.predecessors} disabled={dis} onCommit={(v) => edit(t.no, { predecessors: v })} />}</td>
                    <td>
                      {c.isParent ? `${c.percent}%` : (
                        <SCell col="pct" type="number" label={`Percent complete of task ${t.no}`} value={t.percent} disabled={dis}
                          onCommit={(v) => { const x = n(v); if (!Number.isNaN(x)) edit(t.no, { percent: x }); }} />
                      )}
                    </td>
                    <td><SCell col="who" label={`Assigned to for task ${t.no}`} value={t.assigned} disabled={dis} onCommit={(v) => edit(t.no, { assigned: v })} /></td>
                    <td>{c.totalFloat ?? ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="splitter" role="separator" aria-orientation="vertical" aria-label="Resize grid and Gantt panes" onPointerDown={startSplit} />
        <div className="split-right" ref={rightRef} onScroll={() => syncScroll(rightRef.current, leftRef.current)}>
          <svg className="gantt-head" role="img" aria-label="Timeline header" width={width} height={HEAD}>
            <rect width={width} height={HEAD} fill="#1f3a5f" />
            {tk.map((t) => (
              <g key={t.n}>
                <line x1={x(t.n)} x2={x(t.n)} y1={t.major ? 0 : 22} y2={HEAD} stroke="#4c6a94" />
                {t.major && <text x={x(t.n) + 3} y={15} fontSize={11} fontWeight="bold" fill="#fff">{t.major}</text>}
                <text x={x(t.n) + 3} y={36} fontSize={11} fill="#dbe6f5">{t.label}</text>
              </g>
            ))}
          </svg>
          <svg ref={svgRef} role="img" aria-label="Gantt chart" width={width} height={bodyH + 4} data-zoom={zoom}>
            <defs>
              <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#555" /></marker>
              <marker id="arrow-crit" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#c62828" /></marker>
            </defs>
            {rows.map((t, i) => (
              <rect key={t.no} x={0} y={i * ROW} width={width} height={ROW} fill={sel === t.no ? "#dbeafe" : i % 2 ? "#f7f9fc" : "#fff"} onClick={() => setSel(t.no)} />
            ))}
            {tk.map((t) => <line key={t.n} x1={x(t.n)} x2={x(t.n)} y1={0} y2={bodyH} stroke="#e6eaf0" />)}
            {rows.map((t, i) => {
              const c = t.computed!;
              const dxm = drag?.no === t.no && drag.mode === "move" ? Math.round(drag.dx / ppd) * ppd : 0;
              const dxr = drag?.no === t.no && drag.mode === "resize" ? Math.round(drag.dx / ppd) * ppd : 0;
              const x1 = x(dn(c.start)) + dxm;
              const w = Math.max((dn(c.finish) - dn(c.start) + 1) * ppd + dxr, ppd);
              const cy = i * ROW + ROW / 2;
              const color = barColor(t);
              if (t.milestone) {
                const cx = x1 + ppd / 2;
                return <polygon key={t.no} data-milestone="true" role="img" aria-label={`Milestone ${t.name}`} points={`${cx},${cy - 9} ${cx + 9},${cy} ${cx},${cy + 9} ${cx - 9},${cy}`} fill={color} stroke="#fff" onPointerDown={beginDrag(t, "move")} style={{ cursor: canWrite ? "ew-resize" : "default" }} />;
              }
              if (c.isParent) {
                return (
                  <g key={t.no} data-bar="summary">
                    <rect x={x1} y={cy - 5} width={w} height={8} fill="#1f2937" />
                    <polygon points={`${x1},${cy + 3} ${x1 + 8},${cy + 3} ${x1},${cy + 10}`} fill="#1f2937" />
                    <polygon points={`${x1 + w},${cy + 3} ${x1 + w - 8},${cy + 3} ${x1 + w},${cy + 10}`} fill="#1f2937" />
                  </g>
                );
              }
              return (
                <g key={t.no} data-task={t.no}>
                  {c.baselineStart && c.baselineFinish && (
                    <rect data-baseline="true" x={x(dn(c.baselineStart))} y={i * ROW + ROW - 6} width={(dn(c.baselineFinish) - dn(c.baselineStart) + 1) * ppd} height={3} fill="#9e9e9e" />
                  )}
                  <rect data-bar="task" role="img" aria-label={`Bar ${t.name}`} x={x1} y={cy - 9} width={w} height={16} rx={3} fill={color} fillOpacity={0.4} stroke={sel === t.no ? "#000" : color}
                    onPointerDown={beginDrag(t, "move")} style={{ cursor: canWrite ? "grab" : "default" }} />
                  <rect data-progress="true" x={x1} y={cy - 9} width={(w * c.percent) / 100} height={16} rx={3} fill={color} pointerEvents="none" />
                  {canWrite && <rect data-handle="resize" role="img" aria-label={`Resize ${t.name}`} x={x1 + w - 6} y={cy - 9} width={6} height={16} fill="transparent" style={{ cursor: "col-resize" }} onPointerDown={beginDrag(t, "resize")} />}
                  {canWrite && <circle data-handle="link" role="img" aria-label={`Link from ${t.name}`} cx={x1 + w + 9} cy={cy} r={4} fill="#fff" stroke={color} strokeWidth={1.5} style={{ cursor: "crosshair" }} onPointerDown={beginLink(t, x1 + w, cy)} />}
                  {w > 70 && <text x={x1 + 6} y={cy + 4} fontSize={10} fill="#fff" pointerEvents="none">{c.percent > 0 ? `${c.percent}%` : ""}</text>}
                </g>
              );
            })}
            {links.map((l) => (
              <path key={l.key} data-link={l.label} d={l.path} fill="none" stroke={l.critical ? "#c62828" : "#555"} strokeWidth={1} markerEnd={l.critical ? "url(#arrow-crit)" : "url(#arrow)"} pointerEvents="none" />
            ))}
            {linking && <line data-linking="true" x1={linking.x1} y1={linking.y1} x2={linking.x2} y2={linking.y2} stroke="#1e5fa8" strokeWidth={1.5} strokeDasharray="3 2" pointerEvents="none" />}
            <line data-today="true" x1={x(today)} x2={x(today)} y1={0} y2={bodyH} stroke="#2e7d32" strokeDasharray="4 3" />
          </svg>
        </div>
      </div>
    </section>
  );
}
