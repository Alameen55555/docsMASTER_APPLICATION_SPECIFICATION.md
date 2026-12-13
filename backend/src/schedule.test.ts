import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { createApp } from "./app.js";
import { as, testDb } from "./testutil.js";

let app: ReturnType<typeof createApp>;
beforeEach(async () => {
  app = createApp({ db: await testDb(), auth: { mode: "dev" } });
  await request(app).patch("/api/projects/PRJ-001").set(pm).send({ startDate: "2027-01-04" });
});
const pm = as("pm@example.invalid");
const contrib = as("contrib@example.invalid");
const U = "/api/projects/PRJ-001";
const add = (b: object) => request(app).post(`${U}/tasks`).set(pm).send(b);
const get = async () => (await request(app).get(`${U}/schedule`).set(pm)).body;
const task = (s: any, no: number) => s.tasks.find((t: any) => t.no === no);

describe("schedule API", () => {
  it("creates tasks, links predecessors and recomputes dates", async () => {
    expect((await add({ name: "A", duration: 3 })).status).toBe(200);
    await add({ name: "B", duration: 2, predecessors: "1" });
    const s = await get();
    expect(task(s, 2).computed.start).toBe("2027-01-07");
    expect(task(s, 1).successors).toEqual([2]);
    const p = await request(app).patch(`${U}/tasks/1`).set(pm).send({ duration: 5 });
    expect(p.status).toBe(200);
    expect(task(p.body, 2).computed.start).toBe("2027-01-11");
    expect(task(p.body, 2).computed.critical).toBe(true);
    expect(p.body.health.total).toBe(2);
  });

  it("rejects dependency cycles, bad predecessors and invalid fields without changing data", async () => {
    await add({ name: "A" });
    await add({ name: "B", predecessors: "1" });
    expect((await request(app).patch(`${U}/tasks/1`).set(pm).send({ predecessors: "2" })).status).toBe(400);
    expect((await request(app).patch(`${U}/tasks/1`).set(pm).send({ predecessors: "99" })).status).toBe(400);
    expect((await request(app).patch(`${U}/tasks/1`).set(pm).send({ predecessors: "zz" })).status).toBe(400);
    expect((await request(app).patch(`${U}/tasks/1`).set(pm).send({ start: "2027-02-30" })).status).toBe(400);
    expect((await request(app).patch(`${U}/tasks/1`).set(pm).send({ percent: 150 })).status).toBe(400);
    expect(task(await get(), 1).predecessors).toBe("");
  });

  it("indents, outdents, moves and rolls up parents", async () => {
    await add({ name: "Phase" });
    await add({ name: "Child", duration: 4 });
    expect((await request(app).post(`${U}/tasks/1/indent`).set(pm)).status).toBe(400);
    let r = await request(app).post(`${U}/tasks/2/indent`).set(pm);
    expect(r.status).toBe(200);
    expect(task(r.body, 1).computed.isParent).toBe(true);
    expect(task(r.body, 1).computed.duration).toBe(4);
    expect(task(r.body, 2).computed.wbs).toBe("1.1");
    r = await request(app).post(`${U}/tasks/2/outdent`).set(pm);
    expect(task(r.body, 2).parentNo).toBeNull();
    expect(task(r.body, 1).computed.isParent).toBe(false);
    r = await request(app).post(`${U}/tasks/2/move-up`).set(pm);
    expect(task(r.body, 2).computed.wbs).toBe("1");
    expect((await request(app).post(`${U}/tasks/2/move-up`).set(pm)).status).toBe(400);
  });

  it("duplicates a subtree and deletes with dependency cleanup", async () => {
    await add({ name: "P" });
    await add({ name: "C1", duration: 2 });
    await request(app).post(`${U}/tasks/2/indent`).set(pm);
    await add({ name: "After", predecessors: "2" });
    const d = await request(app).post(`${U}/tasks/1/duplicate`).set(pm);
    expect(d.status).toBe(200);
    expect(d.body.tasks).toHaveLength(5);
    expect(d.body.tasks.some((t: any) => t.name === "P (copy)")).toBe(true);
    const del = await request(app).delete(`${U}/tasks/1`).set(pm);
    expect(del.status).toBe(200);
    expect(task(del.body, 3).predecessors).toBe("");
  });

  it("recalculates when holidays change and validates the calendar", async () => {
    await add({ name: "A", duration: 3 });
    await add({ name: "B", duration: 1, predecessors: "1" });
    const c = await request(app).put(`${U}/calendar`).set(pm).send({ workdays: [1, 2, 3, 4, 5], holidays: ["2027-01-05"] });
    expect(c.status).toBe(200);
    expect(task(c.body, 1).computed.finish).toBe("2027-01-07");
    expect((await request(app).put(`${U}/calendar`).set(pm).send({ workdays: [], holidays: [] })).status).toBe(400);
    expect((await request(app).put(`${U}/calendar`).set(pm).send({ workdays: [1], holidays: ["nope"] })).status).toBe(400);
  });

  it("captures the schedule in a baseline and reports variance", async () => {
    await add({ name: "A", duration: 3 });
    await add({ name: "B", duration: 2, predecessors: "1" });
    expect((await request(app).post(`${U}/baselines`).set(pm).send({ name: "Approved" })).status).toBe(201);
    await request(app).patch(`${U}/tasks/1`).set(pm).send({ duration: 5 });
    const s = await get();
    expect(s.baselineVersion).toBe(1);
    expect(task(s, 2).computed.finishVariance).toBe(2);
    expect(s.health.finishVariance).toBe(2);
    const snap = await request(app).get(`${U}/baselines/1`).set(pm);
    expect(snap.body.schedule.tasks).toHaveLength(2);
  });

  it("records history and enforces access", async () => {
    await add({ name: "A" });
    await request(app).patch(`${U}/tasks/1`).set(pm).send({ name: "Renamed" });
    const h = await request(app).get(`${U}/tasks/1/history`).set(pm);
    expect(h.body[0]).toMatchObject({ field: "name", oldValue: "A", newValue: "Renamed" });
    expect((await request(app).get(`${U}/schedule`).set(contrib)).status).toBe(200);
    expect((await request(app).post(`${U}/tasks`).set(contrib).send({ name: "x" })).status).toBe(403);
    expect((await request(app).get(`/api/projects/PRJ-002/schedule`).set(contrib)).status).toBe(404);
  });
});

describe("advanced scheduling tools", () => {
  const imp = (csv: string, commit: boolean, who = pm) => request(app).post(`${U}/schedule/import`).set(who).send({ csv, commit });
  const GOOD = "Task ID,Task Name,Parent ID,Duration,Predecessors,Milestone,Bogus\n1,Phase,,,,,x\n2,Dig,1,3,,,\n3,Pour,1,2,2,,\n4,Done,,,3,yes,\n";

  it("stores actual dates and rejects finish before start", async () => {
    await add({ name: "A" });
    const ok = await request(app).patch(`${U}/tasks/1`).set(pm).send({ actualStart: "2027-01-04", actualFinish: "2027-01-05" });
    expect(task(ok.body, 1).actualFinish).toBe("2027-01-05");
    expect((await request(app).patch(`${U}/tasks/1`).set(pm).send({ actualFinish: "2027-01-01" })).status).toBe(400);
    expect((await request(app).patch(`${U}/tasks/1`).set(pm).send({ actualStart: "bad" })).status).toBe(400);
  });

  it("applies a template with remapped dependencies", async () => {
    const list = await request(app).get("/api/schedule-templates").set(pm);
    expect(list.body.map((t: any) => t.key)).toContain("cutover");
    expect((await request(app).post(`${U}/schedule/template`).set(pm).send({ key: "nope" })).status).toBe(400);
    const r = await request(app).post(`${U}/schedule/template`).set(pm).send({ key: "cutover" });
    expect(r.status).toBe(200);
    expect(r.body.tasks).toHaveLength(6);
    expect(task(r.body, 3).predecessors).toBe("2");
    expect(task(r.body, 3).computed.isParent).toBe(false);
    expect(task(r.body, 1).computed.isParent).toBe(true);
  });

  it("previews without saving, then commits a valid CSV import", async () => {
    const p = await imp(GOOD, false);
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({ commit: false, tasks: 4 });
    expect(p.body.warnings[0]).toMatch(/Bogus/);
    expect((await get()).tasks).toHaveLength(0);
    const c = await imp(GOOD, true);
    expect(c.status).toBe(200);
    expect(c.body.tasks).toHaveLength(4);
    expect(task(c.body, 3).predecessors).toBe("2");
    expect(task(c.body, 4).milestone).toBe(true);
  });

  it("rejects bad imports listing every problem and saves nothing", async () => {
    const bad = "Task ID,Task Name,Parent ID,Duration,Start,Predecessors\n1,A,,2,2027-02-30,\n1,Dup,,1,,\n2,B,9,x,,\n3,C,,1,,7\n";
    const r = await imp(bad, true);
    expect(r.status).toBe(400);
    const msgs = r.body.issues.join("|");
    expect(msgs).toMatch(/duplicate Task ID 1/);
    expect(msgs).toMatch(/not a valid date/);
    expect(msgs).toMatch(/Parent ID 9/);
    expect(msgs).toMatch(/Duration/);
    expect(msgs).toMatch(/not in the file/);
    const cycle = await imp("Task ID,Task Name,Predecessors\n1,A,2\n2,B,1\n", true);
    expect(cycle.status).toBe(400);
    expect(cycle.body.issues.join("|")).toMatch(/Circular/);
    expect((await get()).tasks).toHaveLength(0);
    expect((await imp(GOOD, true, contrib)).status).toBe(403);
  });

  it("exports CSV and neutralises formula injection", async () => {
    await add({ name: "=HYPERLINK(1)", duration: 2 });
    const r = await request(app).get(`${U}/schedule/export.csv`).set(pm);
    expect(r.status).toBe(200);
    expect(r.headers["content-type"]).toMatch(/text\/csv/);
    expect(r.text).toMatch(/^Task ID,WBS,Task Name/);
    expect(r.text).toContain("\x27=HYPERLINK(1)");
  });
});
