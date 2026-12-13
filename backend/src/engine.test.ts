import { describe, it, expect } from "vitest";
import { compute, formatPredecessors, parsePredecessors, validate, type Calendar, type Dep, type TaskInput } from "./engine.js";

const CAL: Calendar = { workdays: [1, 2, 3, 4, 5], holidays: [] };
const START = "2027-01-04"; // Monday
const TODAY = "2027-01-04";

let n = 0;
const task = (no: number, duration: number, deps: Dep[] = [], x: Partial<TaskInput> = {}): TaskInput => ({
  no, parentNo: null, position: ++n, duration, start: null, mode: "auto", milestone: false, percent: 0, deps, ...x,
});
const fs = (p: number, lag = 0): Dep => ({ predecessor: p, type: "FS", lag });
const run = (tasks: TaskInput[], cal = CAL, baseline?: { no: number; start: string; finish: string }[]) => {
  const r = compute(tasks, cal, { projectStart: START, today: TODAY, baseline });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return new Map(r.tasks.map((t) => [t.no, t]));
};
const dates = (m: ReturnType<typeof run>, no: number) => [m.get(no)!.start, m.get(no)!.finish];

describe("dependency types", () => {
  it("FS: successor starts the next working day after the predecessor finishes", () => {
    const m = run([task(1, 3), task(2, 2, [fs(1)]), task(3, 1, [fs(2)])]);
    expect(dates(m, 1)).toEqual(["2027-01-04", "2027-01-06"]);
    expect(dates(m, 2)).toEqual(["2027-01-07", "2027-01-08"]);
    expect(dates(m, 3)).toEqual(["2027-01-11", "2027-01-11"]);
  });
  it("SS with lag", () => {
    const m = run([task(1, 3), task(2, 2, [{ predecessor: 1, type: "SS", lag: 1 }])]);
    expect(dates(m, 2)).toEqual(["2027-01-05", "2027-01-06"]);
  });
  it("FF aligns finishes, with and without lag", () => {
    expect(dates(run([task(1, 3), task(2, 2, [{ predecessor: 1, type: "FF", lag: 0 }])]), 2)).toEqual(["2027-01-05", "2027-01-06"]);
    expect(dates(run([task(1, 3), task(2, 2, [{ predecessor: 1, type: "FF", lag: 1 }])]), 2)).toEqual(["2027-01-06", "2027-01-07"]);
  });
  it("SF: successor finish is constrained by the predecessor start", () => {
    const m = run([task(1, 3), task(2, 2, [{ predecessor: 1, type: "SF", lag: 3 }])]);
    expect(dates(m, 2)).toEqual(["2027-01-06", "2027-01-07"]);
  });
});

describe("lag", () => {
  it("positive FS lag delays; negative lag overlaps", () => {
    expect(dates(run([task(1, 3), task(2, 2, [fs(1, 2)])]), 2)).toEqual(["2027-01-11", "2027-01-12"]);
    expect(dates(run([task(1, 3), task(2, 2, [fs(1, -1)])]), 2)).toEqual(["2027-01-06", "2027-01-07"]);
  });
});

describe("calendars", () => {
  it("skips weekends", () => {
    const m = run([task(1, 5), task(2, 1, [fs(1)])]);
    expect(dates(m, 1)).toEqual(["2027-01-04", "2027-01-08"]);
    expect(dates(m, 2)).toEqual(["2027-01-11", "2027-01-11"]);
  });
  it("skips holidays", () => {
    const m = run([task(1, 3), task(2, 2, [fs(1)])], { ...CAL, holidays: ["2027-01-07"] });
    expect(dates(m, 2)).toEqual(["2027-01-08", "2027-01-11"]);
  });
  it("supports a custom work week", () => {
    const m = run([task(1, 3, [], { start: "2027-01-07" })], { workdays: [0, 1, 2, 3, 4], holidays: [] });
    // Thu 7, Sun 10, Mon 11
    expect(dates(m, 1)).toEqual(["2027-01-07", "2027-01-11"]);
  });
  it("snaps a non-working start date to the next working day", () => {
    expect(dates(run([task(1, 1, [], { start: "2027-01-09" })]), 1)).toEqual(["2027-01-11", "2027-01-11"]);
  });
});

describe("parent rollups", () => {
  it("takes min start, max finish, duration and weighted percent from children", () => {
    const m = run([
      task(1, 0, [], { position: 1 }),
      task(2, 3, [], { parentNo: 1, position: 1, percent: 100 }),
      task(3, 2, [fs(2)], { parentNo: 1, position: 2 }),
    ]);
    const p = m.get(1)!;
    expect(p.isParent).toBe(true);
    expect([p.start, p.finish, p.duration, p.percent]).toEqual(["2027-01-04", "2027-01-08", 5, 60]);
    expect(m.get(2)!.wbs).toBe("1.1");
    expect(m.get(3)!.level).toBe(1);
  });
});

describe("milestones", () => {
  it("are zero-duration and land on the predecessor finish day; successors follow the next day", () => {
    const m = run([task(1, 3), task(2, 0, [fs(1)], { milestone: true }), task(3, 1, [fs(2)])]);
    expect(dates(m, 2)).toEqual(["2027-01-06", "2027-01-06"]);
    expect(m.get(2)!.duration).toBe(0);
    expect(dates(m, 3)).toEqual(["2027-01-07", "2027-01-07"]);
  });
});

describe("critical path and float", () => {
  it("computes float and flags the longest path", () => {
    const m = run([task(1, 3), task(2, 2, [fs(1)]), task(3, 1, [fs(1)]), task(4, 1, [fs(2), fs(3)])]);
    expect(m.get(2)!.critical).toBe(true);
    expect(m.get(4)!.critical).toBe(true);
    expect(m.get(3)!.critical).toBe(false);
    expect(m.get(3)!.totalFloat).toBe(1);
    expect(m.get(1)!.critical).toBe(true);
    expect(m.get(3)!.lateFinish).toBe("2027-01-08");
  });
  it("handles SS network float", () => {
    const m = run([task(1, 3), task(2, 5, [{ predecessor: 1, type: "SS", lag: 0 }])]);
    expect(m.get(1)!.totalFloat).toBe(0);
    expect(m.get(2)!.critical).toBe(true);
  });
});

describe("manual vs automatic scheduling", () => {
  it("manual tasks keep their start; automatic tasks honour a start-no-earlier-than date", () => {
    const m = run([task(1, 3), task(2, 1, [fs(1)], { mode: "manual", start: "2027-01-13" }), task(3, 1, [fs(1)], { start: "2027-01-18" })]);
    expect(dates(m, 2)).toEqual(["2027-01-13", "2027-01-13"]);
    expect(dates(m, 3)).toEqual(["2027-01-18", "2027-01-18"]);
  });
});

describe("baseline variance and recalculation", () => {
  it("measures finish variance in working days and recalculates after a change", () => {
    const base = [{ no: 1, start: "2027-01-04", finish: "2027-01-06" }, { no: 2, start: "2027-01-07", finish: "2027-01-08" }];
    const same = run([task(1, 3), task(2, 2, [fs(1)])], CAL, base);
    expect(same.get(2)!.finishVariance).toBe(0);
    const late = run([task(1, 5), task(2, 2, [fs(1)])], CAL, base);
    expect(dates(late, 2)).toEqual(["2027-01-11", "2027-01-12"]);
    expect(late.get(1)!.finishVariance).toBe(2);
    expect(late.get(2)!.finishVariance).toBe(2);
    const early = run([task(1, 2), task(2, 2, [fs(1)])], CAL, base);
    expect(early.get(2)!.finishVariance).toBe(-1);
  });
});

describe("validation", () => {
  it("rejects cycles, missing and self predecessors, summary predecessors", () => {
    expect(validate([task(1, 1, [fs(2)]), task(2, 1, [fs(1)])], CAL).some((i) => /Circular/.test(i.message))).toBe(true);
    expect(validate([task(1, 1, [fs(9)])], CAL).some((i) => /does not exist/.test(i.message))).toBe(true);
    expect(validate([task(1, 1, [fs(1)])], CAL).some((i) => /itself/.test(i.message))).toBe(true);
    const parentPred = [task(1, 0), task(2, 1, [], { parentNo: 1 }), task(3, 1, [fs(1)])];
    expect(validate(parentPred, CAL).some((i) => /summary task/.test(i.message))).toBe(true);
  });
  it("rejects invalid dates, durations and percentages", () => {
    expect(validate([task(1, 1, [], { start: "2027-02-30" })], CAL)).not.toHaveLength(0);
    expect(validate([task(1, 0)], CAL)).not.toHaveLength(0);
    expect(validate([task(1, 1, [], { percent: 101 })], CAL)).not.toHaveLength(0);
    expect(validate([task(1, 1, [], { mode: "manual" })], CAL)).not.toHaveLength(0);
  });
  it("returns no schedule when invalid", () => {
    const r = compute([task(1, 1, [fs(2)]), task(2, 1, [fs(1)])], CAL, { projectStart: START, today: TODAY });
    expect(r.ok).toBe(false);
  });
  it("rejects a calendar with no working days", () => {
    expect(validate([task(1, 1)], { workdays: [], holidays: [] })).not.toHaveLength(0);
  });
});

describe("predecessor text", () => {
  it("parses and formats", () => {
    const p = parsePredecessors("3, 4SS+2, 5FF-1");
    expect(p.deps).toEqual([fs(3), { predecessor: 4, type: "SS", lag: 2 }, { predecessor: 5, type: "FF", lag: -1 }]);
    expect(formatPredecessors(p.deps)).toBe("3, 4SS+2, 5FF-1");
    expect(parsePredecessors("abc").error).toBeTruthy();
    expect(parsePredecessors("").deps).toEqual([]);
  });
});
