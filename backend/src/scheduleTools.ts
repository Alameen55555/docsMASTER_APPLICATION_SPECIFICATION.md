import { isValidDate, parsePredecessors } from "./engine.js";
import type { Row } from "./schedule.js";
import { PRIORITIES } from "./projects.js";

// Generic starter outlines. Durations are placeholders to be edited; they are not benchmarks.
interface TemplateTask { name: string; level: 0 | 1; duration?: number; milestone?: boolean; pred?: string }
export const SCHEDULE_TEMPLATES: Record<string, { label: string; tasks: TemplateTask[] }> = {
  network_implementation: { label: "Network implementation", tasks: [
    { name: "Planning and design", level: 0 },
    { name: "Site survey", level: 1, duration: 3 },
    { name: "Network design", level: 1, duration: 5, pred: "2" },
    { name: "Design approved", level: 1, milestone: true, pred: "3" },
    { name: "Procurement and build", level: 0 },
    { name: "Order equipment", level: 1, duration: 2, pred: "4" },
    { name: "Staging and configuration", level: 1, duration: 5, pred: "6" },
    { name: "Installation and test", level: 0 },
    { name: "Install equipment", level: 1, duration: 4, pred: "7" },
    { name: "Acceptance testing", level: 1, duration: 3, pred: "9" },
    { name: "Go-live", level: 1, milestone: true, pred: "10" },
  ] },
  infrastructure_deployment: { label: "Infrastructure deployment", tasks: [
    { name: "Preparation", level: 0 },
    { name: "Requirements and architecture", level: 1, duration: 5 },
    { name: "Environment build", level: 1, duration: 8, pred: "2" },
    { name: "Deployment", level: 0 },
    { name: "Deploy components", level: 1, duration: 5, pred: "3" },
    { name: "Integration testing", level: 1, duration: 4, pred: "5" },
    { name: "Deployment complete", level: 1, milestone: true, pred: "6" },
  ] },
  migration: { label: "Migration", tasks: [
    { name: "Assessment", level: 0 },
    { name: "Inventory current state", level: 1, duration: 4 },
    { name: "Migration plan", level: 1, duration: 3, pred: "2" },
    { name: "Execution", level: 0 },
    { name: "Pilot migration", level: 1, duration: 5, pred: "3" },
    { name: "Full migration", level: 1, duration: 10, pred: "5" },
    { name: "Validation", level: 1, duration: 3, pred: "6" },
    { name: "Migration complete", level: 1, milestone: true, pred: "7" },
  ] },
  site_installation: { label: "Site installation", tasks: [
    { name: "Site readiness", level: 0 },
    { name: "Site access and permits", level: 1, duration: 5 },
    { name: "Install", level: 0 },
    { name: "Mobilize crew", level: 1, duration: 2, pred: "2" },
    { name: "Install and commission", level: 1, duration: 6, pred: "4" },
    { name: "Site sign-off", level: 1, milestone: true, pred: "5" },
  ] },
  cutover: { label: "Cutover", tasks: [
    { name: "Pre-cutover", level: 0 },
    { name: "Cutover readiness review", level: 1, duration: 2 },
    { name: "Go/no-go decision", level: 1, milestone: true, pred: "2" },
    { name: "Cutover", level: 0 },
    { name: "Execute cutover", level: 1, duration: 1, pred: "3" },
    { name: "Post-cutover verification", level: 1, duration: 2, pred: "5" },
  ] },
  closure: { label: "Closure", tasks: [
    { name: "Closure activities", level: 0 },
    { name: "Final deliverables handover", level: 1, duration: 3 },
    { name: "Customer acceptance", level: 1, duration: 2, pred: "2" },
    { name: "Lessons learned", level: 1, duration: 2, pred: "3" },
    { name: "Project closed", level: 1, milestone: true, pred: "4" },
  ] },
};

export function templateRows(key: string, nextNo: number, basePosition: number): Row[] | null {
  const t = SCHEDULE_TEMPLATES[key];
  if (!t) return null;
  const rows: Row[] = [];
  let parent: number | null = null;
  const pos = new Map<number | null, number>();
  t.tasks.forEach((x, i) => {
    const no = nextNo + i;
    if (x.level === 0) parent = no;
    const p = x.level === 0 ? null : parent;
    pos.set(p, (pos.get(p) ?? (p === null ? basePosition : 0)) + 1);
    const deps = x.pred ? parsePredecessors(x.pred.split(",").map((n) => String(nextNo + Number(n) - 1)).join(",")).deps : [];
    rows.push({
      no, parentNo: p, position: pos.get(p)!, name: x.name, duration: x.milestone ? 0 : x.duration ?? 1, start: null, mode: "auto",
      milestone: !!x.milestone, percent: 0, priority: "Medium", assigned: "", notes: "", actualStart: null, actualFinish: null, deps,
    });
  });
  return rows;
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x.trim() !== "")) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== "")) rows.push(row);
  return rows;
}

// Neutralise spreadsheet formula injection in exported cells.
const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (rows: unknown[][]) => rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

const COLUMNS: Record<string, string> = {
  "task id": "id", id: "id", "task name": "name", name: "name", "parent id": "parent", parent: "parent",
  duration: "duration", start: "start", predecessors: "preds", "% complete": "percent", percent: "percent",
  "assigned to": "assigned", milestone: "milestone", priority: "priority", notes: "notes",
  "actual start": "actualStart", "actual finish": "actualFinish",
};

export interface ImportResult { rows: Row[]; errors: string[]; warnings: string[] }

// Columns not listed above (and computed columns such as Finish, Float, WBS) are ignored and reported.
export function buildImport(csv: string, nextNo: number, basePosition: number): ImportResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const table = parseCsv(csv);
  if (table.length < 2) return { rows: [], errors: ["File needs a header row and at least one task"], warnings };
  if (table.length > 2001) return { rows: [], errors: ["Import is limited to 2000 tasks"], warnings };
  const header = table[0].map((h) => COLUMNS[h.trim().toLowerCase()] ?? null);
  table[0].forEach((h, i) => { if (!header[i]) warnings.push(`Column "${h.trim()}" is not supported and was ignored`); });
  if (!header.includes("id") || !header.includes("name")) return { rows: [], errors: ["Columns \"Task ID\" and \"Task Name\" are required"], warnings };

  const fileIds = new Map<string, number>();
  const parsed = table.slice(1).map((cells, i) => {
    const o: Record<string, string> = {};
    header.forEach((k, ci) => { if (k) o[k] = (cells[ci] ?? "").trim(); });
    return { o, line: i + 2 };
  });
  parsed.forEach(({ o, line }, i) => {
    if (!/^\d+$/.test(o.id ?? "")) errors.push(`Line ${line}: Task ID must be a whole number (file-local; new IDs are assigned on import)`);
    else if (fileIds.has(o.id)) errors.push(`Line ${line}: duplicate Task ID ${o.id}`);
    else fileIds.set(o.id, nextNo + i);
  });

  const rows: Row[] = [];
  const counters = new Map<number | null, number>();
  parsed.forEach(({ o, line }, i) => {
    const bad = (m: string) => errors.push(`Line ${line}: ${m}`);
    const name = o.name ?? "";
    if (!name || name.length > 300) bad("Task Name must be 1-300 characters");
    const milestone = /^(y|yes|true|1|x)$/i.test(o.milestone ?? "");
    const durText = o.duration ?? "";
    let duration = milestone ? 0 : 1;
    if (durText !== "") {
      const d = Number(durText);
      if (!Number.isInteger(d) || d < 0 || d > 5000) bad("Duration must be a whole number of working days");
      else duration = milestone ? 0 : d;
    }
    for (const k of ["start", "actualStart", "actualFinish"]) if (o[k] && !isValidDate(o[k])) bad(`${k === "start" ? "Start" : k === "actualStart" ? "Actual Start" : "Actual Finish"} "${o[k]}" is not a valid date (YYYY-MM-DD)`);
    const percent = o.percent ? Number(o.percent.replace(/%$/, "")) : 0;
    if (!Number.isInteger(percent) || percent < 0 || percent > 100) bad("% Complete must be a whole number 0-100");
    let priority = "Medium";
    if (o.priority) {
      const p = PRIORITIES.find((x) => x.toLowerCase() === o.priority.toLowerCase());
      if (p) priority = p; else bad(`Priority must be one of ${PRIORITIES.join(", ")}`);
    }
    let parentNo: number | null = null;
    if (o.parent) {
      if (!fileIds.has(o.parent)) bad(`Parent ID ${o.parent} does not exist in the file`);
      else parentNo = fileIds.get(o.parent)!;
    }
    let deps: Row["deps"] = [];
    if (o.preds) {
      const p = parsePredecessors(o.preds);
      if (p.error) bad(p.error);
      else {
        deps = p.deps.map((d) => ({ ...d, predecessor: fileIds.get(String(d.predecessor)) ?? -1 }));
        if (deps.some((d) => d.predecessor === -1)) bad(`Predecessors "${o.preds}" refer to a Task ID that is not in the file`);
      }
    }
    counters.set(parentNo, (counters.get(parentNo) ?? (parentNo === null ? basePosition : 0)) + 1);
    rows.push({
      no: nextNo + i, parentNo, position: counters.get(parentNo)!, name, duration, start: o.start || null, mode: "auto", milestone, percent,
      priority, assigned: (o.assigned ?? "").slice(0, 200), notes: (o.notes ?? "").slice(0, 4000), actualStart: o.actualStart || null, actualFinish: o.actualFinish || null, deps,
    });
  });
  return { rows, errors, warnings };
}
