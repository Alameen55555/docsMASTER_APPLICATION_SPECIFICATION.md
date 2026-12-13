// Authoritative scheduling engine. Pure functions only: no I/O, no clock (callers pass `today`).
// Model: dates are YYYY-MM-DD working days. Durations are working days. Finish is INCLUSIVE, so a
// 1-day task has start === finish. Milestones are zero-duration points (start === finish).
// Parents ("summary tasks") are rollups of their children and take no part in the dependency network.

export type DepType = "FS" | "SS" | "FF" | "SF";
export const DEP_TYPES: DepType[] = ["FS", "SS", "FF", "SF"];

export interface Dep { predecessor: number; type: DepType; lag: number }
export interface Calendar { workdays: number[]; holidays: string[] }
export interface TaskInput {
  no: number;
  parentNo: number | null;
  position: number;
  duration: number;
  start: string | null;
  mode: "auto" | "manual";
  milestone: boolean;
  percent: number;
  deps: Dep[];
}
export interface BaselineTask { no: number; start: string; finish: string }
export interface Issue { task?: number; message: string }

export interface Computed {
  no: number;
  wbs: string;
  level: number;
  isParent: boolean;
  start: string;
  finish: string;
  duration: number;
  percent: number;
  lateStart: string | null;
  lateFinish: string | null;
  totalFloat: number | null;
  critical: boolean;
  baselineStart: string | null;
  baselineFinish: string | null;
  startVariance: number | null;
  finishVariance: number | null;
  status: "Not Started" | "In Progress" | "Completed";
  overdue: boolean;
}

export interface Health {
  total: number;
  completed: number;
  inProgress: number;
  notStarted: number;
  overdue: number;
  critical: number;
  unassigned: number;
  upcomingMilestones: number[];
  projectStart: string | null;
  projectFinish: string | null;
  baselineFinish: string | null;
  finishVariance: number | null;
}

export type Result =
  | { ok: true; tasks: Computed[]; projectStart: string; projectFinish: string | null; errors: [] }
  | { ok: false; errors: Issue[]; tasks: []; projectStart: string; projectFinish: null };

const DAY = 86400000;
const GUARD = 20000;
export const toNum = (s: string) => Math.round(Date.parse(`${s}T00:00:00Z`) / DAY);
export const toStr = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);
export const isValidDate = (s: unknown): s is string =>
  typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && toStr(toNum(s)) === s && s >= "1990-01-01" && s <= "2100-12-31";

export class Cal {
  private wd: Set<number>;
  private hol: Set<number>;
  constructor(c: Calendar) {
    this.wd = new Set(c.workdays);
    this.hol = new Set(c.holidays.map(toNum));
  }
  isWork(n: number) {
    return this.wd.has((((n + 4) % 7) + 7) % 7) && !this.hol.has(n);
  }
  snap(n: number) {
    for (let i = 0; i < GUARD; i++, n++) if (this.isWork(n)) return n;
    throw new Error("Calendar has no working days");
  }
  add(n: number, k: number) {
    n = this.snap(n);
    let left = Math.abs(k);
    const step = k < 0 ? -1 : 1;
    for (let i = 0; left > 0; i++) {
      if (i > GUARD) throw new Error("Calendar has no working days");
      n += step;
      if (this.isWork(n)) left--;
    }
    return n;
  }
  // Signed number of working-day steps from a to b (add(a, between(a, b)) === b for working days).
  between(a: number, b: number) {
    a = this.snap(a);
    b = this.snap(b);
    if (a === b) return 0;
    const [lo, hi, sign] = a < b ? [a, b, 1] : [b, a, -1];
    let c = 0;
    for (let d = lo + 1; d <= hi; d++) if (this.isWork(d)) c++;
    return c * sign;
  }
  finishOf(start: number, dur: number) {
    return dur <= 0 ? this.snap(start) : this.add(start, dur - 1);
  }
  startOf(finish: number, dur: number) {
    return dur <= 0 ? this.snap(finish) : this.add(finish, -(dur - 1));
  }
}

export function validateCalendar(c: Calendar): Issue[] {
  const out: Issue[] = [];
  if (!Array.isArray(c.workdays) || c.workdays.length === 0 || c.workdays.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
    out.push({ message: "Calendar needs at least one working weekday (0=Sunday .. 6=Saturday)" });
  }
  for (const h of c.holidays) if (!isValidDate(h)) out.push({ message: `Invalid holiday date: ${String(h)}` });
  return out;
}

const DEP_RE = /^(\d+)\s*(FS|SS|FF|SF)?\s*(?:([+-])\s*(\d+)\s*d?)?$/i;

export function parsePredecessors(text: string): { deps: Dep[]; error?: string } {
  const deps: Dep[] = [];
  for (const part of text.split(",").map((p) => p.trim()).filter(Boolean)) {
    const m = DEP_RE.exec(part);
    if (!m) return { deps: [], error: `Cannot read predecessor "${part}" (use e.g. 3, 3SS+2, 4FF-1)` };
    deps.push({ predecessor: Number(m[1]), type: (m[2]?.toUpperCase() as DepType) ?? "FS", lag: m[3] ? (m[3] === "-" ? -1 : 1) * Number(m[4]) : 0 });
  }
  return { deps };
}

export const formatPredecessors = (deps: Dep[]) =>
  deps.map((d) => `${d.predecessor}${d.type === "FS" && d.lag === 0 ? "" : d.type}${d.lag ? (d.lag > 0 ? "+" : "") + d.lag : ""}`).join(", ");

interface Node { t: TaskInput; children: Node[]; wbs: string; level: number }

function buildTree(tasks: TaskInput[], issues: Issue[]) {
  const byNo = new Map<number, Node>();
  for (const t of tasks) {
    if (byNo.has(t.no)) issues.push({ task: t.no, message: "Duplicate task ID" });
    byNo.set(t.no, { t, children: [], wbs: "", level: 0 });
  }
  const roots: Node[] = [];
  for (const n of byNo.values()) {
    const p = n.t.parentNo === null ? undefined : byNo.get(n.t.parentNo);
    if (n.t.parentNo !== null && !p) issues.push({ task: n.t.no, message: `Parent task ${n.t.parentNo} does not exist` });
    (p ? p.children : roots).push(n);
  }
  const order: Node[] = [];
  const seen = new Set<number>();
  const walk = (nodes: Node[], prefix: string, level: number) => {
    nodes.sort((a, b) => a.t.position - b.t.position || a.t.no - b.t.no).forEach((n, i) => {
      if (seen.has(n.t.no)) return;
      seen.add(n.t.no);
      n.wbs = prefix ? `${prefix}.${i + 1}` : String(i + 1);
      n.level = level;
      order.push(n);
      walk(n.children, n.wbs, level + 1);
    });
  };
  walk(roots, "", 0);
  if (order.length < byNo.size) issues.push({ message: "Task hierarchy contains a cycle" });
  return { byNo, order };
}

export function validate(tasks: TaskInput[], cal: Calendar): Issue[] {
  const issues: Issue[] = validateCalendar(cal);
  const { byNo } = buildTree(tasks, issues);
  for (const t of tasks) {
    const node = byNo.get(t.no)!;
    const parent = node.children.length > 0;
    if (!Number.isInteger(t.duration) || t.duration < 0 || t.duration > 10000) issues.push({ task: t.no, message: "Duration must be a whole number of working days (0-10000)" });
    else if (!parent && !t.milestone && t.duration < 1) issues.push({ task: t.no, message: "Duration must be at least 1 day (mark as a milestone for zero duration)" });
    if (t.start !== null && !isValidDate(t.start)) issues.push({ task: t.no, message: `Invalid start date: ${String(t.start)}` });
    if (t.mode === "manual" && !parent && t.start === null) issues.push({ task: t.no, message: "Manual tasks need a start date" });
    if (!Number.isInteger(t.percent) || t.percent < 0 || t.percent > 100) issues.push({ task: t.no, message: "% complete must be 0-100" });
    if (parent && t.deps.length > 0) issues.push({ task: t.no, message: "Summary (parent) tasks cannot have predecessors" });
    const seenPred = new Set<number>();
    for (const d of t.deps) {
      const p = byNo.get(d.predecessor);
      if (d.predecessor === t.no) issues.push({ task: t.no, message: "A task cannot depend on itself" });
      else if (!p) issues.push({ task: t.no, message: `Predecessor ${d.predecessor} does not exist` });
      else if (p.children.length > 0) issues.push({ task: t.no, message: `Predecessor ${d.predecessor} is a summary task; link to its subtasks instead` });
      if (!DEP_TYPES.includes(d.type)) issues.push({ task: t.no, message: `Invalid dependency type ${String(d.type)}` });
      if (!Number.isInteger(d.lag) || Math.abs(d.lag) > 3650) issues.push({ task: t.no, message: "Lag must be a whole number of working days (+/-3650)" });
      if (seenPred.has(d.predecessor)) issues.push({ task: t.no, message: `Duplicate predecessor ${d.predecessor}` });
      seenPred.add(d.predecessor);
    }
  }
  if (issues.length === 0) {
    const cyc = findCycle(tasks);
    if (cyc) issues.push({ task: cyc[0], message: `Circular dependency: ${cyc.join(" â†’ ")}` });
  }
  return issues;
}

function findCycle(tasks: TaskInput[]): number[] | null {
  const deps = new Map(tasks.map((t) => [t.no, t.deps.map((d) => d.predecessor)]));
  const state = new Map<number, 1 | 2>();
  const stack: number[] = [];
  const visit = (n: number): number[] | null => {
    state.set(n, 1);
    stack.push(n);
    for (const p of deps.get(n) ?? []) {
      if (state.get(p) === 1) return [...stack.slice(stack.indexOf(p)), p];
      if (!state.has(p)) {
        const c = visit(p);
        if (c) return c;
      }
    }
    stack.pop();
    state.set(n, 2);
    return null;
  };
  for (const t of tasks) if (!state.has(t.no)) {
    const c = visit(t.no);
    if (c) return c.reverse();
  }
  return null;
}

export function compute(
  tasks: TaskInput[],
  calendar: Calendar,
  opts: { projectStart: string; today: string; baseline?: BaselineTask[] },
): Result {
  const issues = validate(tasks, calendar);
  if (!isValidDate(opts.projectStart)) issues.push({ message: "Invalid project start date" });
  if (issues.length) return { ok: false, errors: issues, tasks: [], projectStart: opts.projectStart, projectFinish: null };

  const cal = new Cal(calendar);
  const { byNo, order } = buildTree(tasks, []);
  const leaves = order.filter((n) => n.children.length === 0);
  const dur = (n: Node) => (n.t.milestone ? 0 : n.t.duration);
  const pStart = cal.snap(toNum(opts.projectStart));

  // Topological order over the leaf network (cycles were rejected by validate).
  const succs = new Map<number, { to: number; dep: Dep }[]>();
  const indeg = new Map<number, number>();
  for (const n of leaves) {
    indeg.set(n.t.no, n.t.deps.length);
    for (const d of n.t.deps) succs.set(d.predecessor, [...(succs.get(d.predecessor) ?? []), { to: n.t.no, dep: d }]);
  }
  const queue = leaves.filter((n) => indeg.get(n.t.no) === 0).map((n) => n.t.no);
  const topo: number[] = [];
  while (queue.length) {
    const no = queue.shift()!;
    topo.push(no);
    for (const s of succs.get(no) ?? []) {
      indeg.set(s.to, indeg.get(s.to)! - 1);
      if (indeg.get(s.to) === 0) queue.push(s.to);
    }
  }

  const ES = new Map<number, number>();
  const EF = new Map<number, number>();
  for (const no of topo) {
    const n = byNo.get(no)!;
    const d = dur(n);
    const floor = n.t.start ? cal.snap(toNum(n.t.start)) : pStart;
    let es: number;
    if (n.t.mode === "manual") {
      es = floor;
    } else {
      es = floor;
      for (const dep of n.t.deps) {
        const pS = ES.get(dep.predecessor)!;
        const pF = EF.get(dep.predecessor)!;
        let c: number;
        if (dep.type === "FS") c = n.t.milestone ? cal.add(pF, dep.lag) : cal.add(pF, 1 + dep.lag);
        else if (dep.type === "SS") c = cal.add(pS, dep.lag);
        else if (dep.type === "FF") c = cal.startOf(cal.add(pF, dep.lag), d);
        else c = cal.startOf(cal.add(pS, dep.lag), d);
        if (c > es) es = c;
      }
    }
    ES.set(no, es);
    EF.set(no, cal.finishOf(es, d));
  }

  const pFinish = leaves.length ? Math.max(...leaves.map((n) => EF.get(n.t.no)!)) : null;
  const LF = new Map<number, number>();
  const LS = new Map<number, number>();
  for (const no of [...topo].reverse()) {
    const n = byNo.get(no)!;
    const d = dur(n);
    let lf = pFinish!;
    for (const s of succs.get(no) ?? []) {
      const sn = byNo.get(s.to)!;
      const sLS = LS.get(s.to)!;
      const sLF = LF.get(s.to)!;
      let c: number;
      if (s.dep.type === "FS") c = sn.t.milestone ? cal.add(sLS, -s.dep.lag) : cal.add(sLS, -1 - s.dep.lag);
      else if (s.dep.type === "SS") c = cal.finishOf(cal.add(sLS, -s.dep.lag), d);
      else if (s.dep.type === "FF") c = cal.add(sLF, -s.dep.lag);
      else c = cal.finishOf(cal.add(sLF, -s.dep.lag), d);
      if (c < lf) lf = c;
    }
    LF.set(no, lf);
    LS.set(no, cal.startOf(lf, d));
  }

  const base = new Map((opts.baseline ?? []).map((b) => [b.no, b]));
  const today = toNum(opts.today);
  const out = new Map<number, Computed>();
  const mk = (n: Node, c: Partial<Computed>): Computed => ({
    no: n.t.no, wbs: n.wbs, level: n.level, isParent: n.children.length > 0,
    start: "", finish: "", duration: 0, percent: n.t.percent, lateStart: null, lateFinish: null, totalFloat: null, critical: false,
    baselineStart: null, baselineFinish: null, startVariance: null, finishVariance: null, status: "Not Started", overdue: false, ...c,
  });

  // Children before parents (reverse of pre-order is a valid bottom-up order).
  for (const n of [...order].reverse()) {
    const no = n.t.no;
    let c: Computed;
    if (n.children.length === 0) {
      const es = ES.get(no)!;
      const ef = EF.get(no)!;
      const fl = cal.between(es, LS.get(no)!);
      c = mk(n, { start: toStr(es), finish: toStr(ef), duration: dur(n), lateStart: toStr(LS.get(no)!), lateFinish: toStr(LF.get(no)!), totalFloat: fl, critical: fl <= 0 });
    } else {
      const kids = n.children.map((k) => out.get(k.t.no)!);
      const s = kids.map((k) => k.start).sort()[0];
      const f = kids.map((k) => k.finish).sort().reverse()[0];
      const weight = kids.reduce((a, k) => a + k.duration, 0);
      const pct = weight > 0 ? kids.reduce((a, k) => a + k.percent * k.duration, 0) / weight : kids.reduce((a, k) => a + k.percent, 0) / kids.length;
      const floats = kids.map((k) => k.totalFloat).filter((x): x is number => x !== null);
      const ls = kids.map((k) => k.lateStart).filter((x): x is string => !!x).sort()[0] ?? null;
      const lf = kids.map((k) => k.lateFinish).filter((x): x is string => !!x).sort().reverse()[0] ?? null;
      c = mk(n, { start: s, finish: f, duration: cal.between(toNum(s), toNum(f)) + 1, percent: Math.round(pct), lateStart: ls, lateFinish: lf, totalFloat: floats.length ? Math.min(...floats) : null, critical: kids.some((k) => k.critical) });
    }
    const b = base.get(no);
    if (b && !c.isParent) {
      c.baselineStart = b.start;
      c.baselineFinish = b.finish;
    }
    out.set(no, c);
  }
  // Parent baselines roll up from children that have one.
  for (const n of [...order].reverse()) {
    const c = out.get(n.t.no)!;
    if (c.isParent) {
      const kb = n.children.map((k) => out.get(k.t.no)!).filter((k) => k.baselineStart);
      if (kb.length) {
        c.baselineStart = kb.map((k) => k.baselineStart!).sort()[0];
        c.baselineFinish = kb.map((k) => k.baselineFinish!).sort().reverse()[0];
      }
    }
    if (c.baselineStart && c.baselineFinish) {
      c.startVariance = cal.between(toNum(c.baselineStart), toNum(c.start));
      c.finishVariance = cal.between(toNum(c.baselineFinish), toNum(c.finish));
    }
    c.status = c.percent >= 100 ? "Completed" : c.percent > 0 ? "In Progress" : "Not Started";
    c.overdue = c.percent < 100 && toNum(c.finish) < today;
  }

  const tasksOut = order.map((n) => out.get(n.t.no)!);
  return { ok: true, tasks: tasksOut, projectStart: toStr(pStart), projectFinish: pFinish === null ? null : toStr(pFinish), errors: [] };
}

export function health(
  r: Extract<Result, { ok: true }>,
  extra: { assigned: Map<number, boolean>; milestones: Set<number>; today: string; baselineFinish: string | null; calendar: Calendar },
): Health {
  const leaves = r.tasks.filter((t) => !t.isParent);
  const calFinish = r.projectFinish;
  const upcoming = leaves
    .filter((t) => extra.milestones.has(t.no) && t.percent < 100 && t.start >= extra.today)
    .sort((a, b) => a.start.localeCompare(b.start))
    .slice(0, 5)
    .map((t) => t.no);
  return {
    total: leaves.length,
    completed: leaves.filter((t) => t.status === "Completed").length,
    inProgress: leaves.filter((t) => t.status === "In Progress").length,
    notStarted: leaves.filter((t) => t.status === "Not Started").length,
    overdue: leaves.filter((t) => t.overdue).length,
    critical: leaves.filter((t) => t.critical).length,
    unassigned: leaves.filter((t) => !extra.milestones.has(t.no) && !extra.assigned.get(t.no)).length,
    upcomingMilestones: upcoming,
    projectStart: leaves.length ? leaves.map((t) => t.start).sort()[0] : null,
    projectFinish: calFinish,
    baselineFinish: extra.baselineFinish,
    finishVariance: extra.baselineFinish && calFinish ? new Cal(extra.calendar).between(toNum(extra.baselineFinish), toNum(calFinish)) : null,
  };
}
