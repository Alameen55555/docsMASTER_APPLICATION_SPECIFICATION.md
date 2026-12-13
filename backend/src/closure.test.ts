import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { createApp } from "./app.js";
import { as, testDb } from "./testutil.js";

let app: ReturnType<typeof createApp>;
beforeEach(async () => {
  app = createApp({ db: await testDb(), auth: { mode: "dev" } });
});
const pm = as("pm@example.invalid");
const contrib = as("contrib@example.invalid");
const readonly = as("readonly@example.invalid");
const C = "/api/projects/PRJ-001/closure";
const post = (path: string, body: object, who = pm) => request(app).post(`${C}${path}`).set(who).send(body);

async function makeReady() {
  await post("/checklist/template", {});
  const list = (await request(app).get(C).set(pm)).body.checklist as { no: number }[];
  for (const i of list) await request(app).patch(`${C}/items/checklist/${i.no}`).set(pm).send({ status: "Done" });
  await post("/items", { kind: "deliverable", title: "Final design", status: "Accepted" });
  await request(app).put(`${C}/acceptance`).set(pm).send({ status: "Accepted", acceptedBy: "Customer rep", date: "2026-01-02" });
}

describe("closure workflow", () => {
  it("applies the checklist template idempotently and reports blockers", async () => {
    expect((await post("/checklist/template", {})).body.added).toBe(9);
    expect((await post("/checklist/template", {})).body.added).toBe(0);
    const r = await request(app).get(C).set(pm);
    expect(r.body.readiness.ready).toBe(false);
    expect(r.body.readiness.blockers.join(" ")).toMatch(/9 checklist item/);
    expect((await post("/approve", { confirm: true })).status).toBe(409);
  });

  it("validates items and acceptance", async () => {
    expect((await post("/items", { kind: "nope", title: "x" })).status).toBe(400);
    expect((await post("/items", { kind: "lesson", title: "" })).status).toBe(400);
    expect((await post("/items", { kind: "deliverable", title: "x", status: "Bogus" })).status).toBe(400);
    expect((await post("/items", { kind: "deliverable", title: "x", date: "2026-13-45" })).status).toBe(400);
    const bad = await request(app).put(`${C}/acceptance`).set(pm).send({ status: "Accepted" });
    expect(bad.status).toBe(400);
  });

  it("approves closure once ready, locks records and can reopen", async () => {
    await makeReady();
    expect((await post("/approve", {})).status).toBe(400);
    const ok = await post("/approve", { confirm: true, closureDate: "2026-02-01" });
    expect(ok.status).toBe(200);
    expect(ok.body.state).toMatchObject({ closureDate: "2026-02-01", closedBy: "Jordan Lee" });
    expect((await request(app).get("/api/projects/PRJ-001").set(pm)).body.status).toBe("Closed");
    expect((await post("/items", { kind: "lesson", title: "late" })).status).toBe(409);
    const re = await post("/reopen", {});
    expect(re.status).toBe(200);
    expect((await request(app).get("/api/projects/PRJ-001").set(pm)).body.status).toBe("Closure");
    expect((await post("/items", { kind: "lesson", title: "now ok" })).status).toBe(201);
  });

  it("warns about open risks without blocking", async () => {
    await request(app).post("/api/projects/PRJ-001/registers/risk").set(pm).send({ title: "Left open", fields: { probability: 2, impact: 2 } });
    await makeReady();
    const r = (await request(app).get(C).set(pm)).body.readiness;
    expect(r.ready).toBe(true);
    expect(r.warnings.join(" ")).toMatch(/1 risk/);
  });

  it("enforces access", async () => {
    expect((await post("/items", { kind: "lesson", title: "x" }, contrib)).status).toBe(403);
    expect((await request(app).get(C).set(contrib)).status).toBe(200);
    expect((await request(app).get(C).set(readonly)).status).toBe(404);
    expect((await request(app).get(C)).status).toBe(401);
  });
});

describe("benefits", () => {
  it("tracks KPIs with monthly measurements and flags short monitoring", async () => {
    const b = await post("/benefits", { kpi: "Ticket volume", unit: "per week", baseline: 100, target: 60, owner: "Sam" });
    expect(b.status).toBe(201);
    expect(b.body).toMatchObject({ code: "B-001", status: "Not Started", monthsMeasured: 0, monitoringComplete: false });
    expect((await post("/benefits", { kpi: "x", baseline: "abc" })).status).toBe(400);
    expect((await post("/benefits/1/measurements", { measuredOn: "2999-01-01", actual: 1 })).status).toBe(400);
    expect((await post("/benefits/1/measurements", { measuredOn: "2026-01-15", actual: "x" })).status).toBe(400);
    await post("/benefits/1/measurements", { measuredOn: "2026-01-15", actual: 90 });
    expect((await post("/benefits/1/measurements", { measuredOn: "2026-01-15", actual: 91 })).status).toBe(409);
    await post("/benefits/1/measurements", { measuredOn: "2026-02-15", actual: 80 });
    const last = await post("/benefits/1/measurements", { measuredOn: "2026-03-15", actual: 70, comments: "improving" });
    expect(last.body).toMatchObject({ monthsMeasured: 3, monitoringComplete: true, latest: { actual: 70, measuredOn: "2026-03-15" } });
    const p = await request(app).patch(`${C}/benefits/1`).set(pm).send({ status: "On Track" });
    expect(p.body.status).toBe("On Track");
    expect((await request(app).patch(`${C}/benefits/1`).set(pm).send({ status: "Great" })).status).toBe(400);
    expect((await request(app).patch(`${C}/benefits/9`).set(pm).send({ status: "At Risk" })).status).toBe(404);
  });

  it("stays editable after closure, and exports CSV", async () => {
    await post("/benefits", { kpi: "Uptime", baseline: 90, target: 99 });
    await makeReady();
    await post("/approve", { confirm: true });
    expect((await post("/benefits/1/measurements", { measuredOn: "2026-01-10", actual: 95 })).status).toBe(201);
    const csv = await request(app).get(`${C}/export.csv`).set(pm);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain("Uptime");
    expect(csv.text).toContain("Customer rep");
  });
});

describe("closure and benefits reports", () => {
  it("generates both reports from the closure records and flags gaps", async () => {
    await post("/benefits", { kpi: "Uptime", baseline: 90 });
    const closure = await request(app).post("/api/projects/PRJ-001/reports/preview").set(pm).send({ type: "closure" });
    expect(closure.status).toBe(200);
    const keys = closure.body.sections.map((s: { key: string }) => s.key);
    expect(keys).toContain("closure_checklist");
    expect(JSON.stringify(closure.body)).toMatch(/Closure has not been approved/);
    const ben = await request(app).post("/api/projects/PRJ-001/reports/preview").set(pm).send({ type: "benefits_realization" });
    expect(ben.status).toBe(200);
    expect(JSON.stringify(ben.body)).toMatch(/0 of 3 required months/);
    expect(JSON.stringify(ben.body)).toMatch(/baseline or target is missing/);
  });
});
