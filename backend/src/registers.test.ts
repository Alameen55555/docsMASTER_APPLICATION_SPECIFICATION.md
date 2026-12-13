import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { createApp } from "./app.js";
import { as, testDb } from "./testutil.js";
import { severityOf } from "./registers.js";

let app: ReturnType<typeof createApp>;
beforeEach(async () => {
  app = createApp({ db: await testDb(), auth: { mode: "dev" } });
});
const pm = as("pm@example.invalid");
const contrib = as("contrib@example.invalid");
const readonly = as("readonly@example.invalid");
const R = "/api/projects/PRJ-001/registers";
const post = (kind: string, b: object, who = pm) => request(app).post(`${R}/${kind}`).set(who).send(b);

describe("risk scoring", () => {
  it("derives severity from probability x impact", () => {
    expect(severityOf(1, 2).label).toBe("Low");
    expect(severityOf(2, 3).label).toBe("Medium");
    expect(severityOf(3, 4).label).toBe("High");
    expect(severityOf(5, 5)).toEqual({ score: 25, label: "Critical" });
  });
});

describe("registers API", () => {
  it("numbers items per register, computes risk severity and flags overdue", async () => {
    const a = await post("risk", { title: "Vendor delay", owner: "Sam", date: "2020-01-01", fields: { probability: 3, impact: 4 } });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ code: "R-001", severity: "High", severityScore: 12, overdue: true, status: "Open" });
    expect((await post("risk", { title: "Second" })).body).toMatchObject({ code: "R-002", fields: { probability: 3, impact: 3 }, severity: "Medium" });
    expect((await post("issue", { title: "Outage", priority: "Critical" })).body.code).toBe("I-001");
    const list = await request(app).get(`${R}/risk`).set(pm);
    expect(list.body.total).toBe(2);
  });

  it("validates input and rich text is sanitized", async () => {
    expect((await post("risk", { title: "" })).status).toBe(400);
    expect((await post("risk", { title: "x", fields: { probability: 9 } })).status).toBe(400);
    expect((await post("issue", { title: "x", priority: "Huge" })).status).toBe(400);
    expect((await post("action", { title: "x", date: "2027-02-30" })).status).toBe(400);
    expect((await post("decision", { title: "x", priority: "High" })).status).toBe(400);
    expect((await post("meeting_note", { title: "Kickoff" })).status).toBe(400);
    expect((await request(app).get(`${R}/nope`).set(pm)).status).toBe(404);
    const r = await post("issue", { title: "x", description: '<p onclick="x()">hi</p><script>alert(1)</script>' });
    expect(r.body.description).not.toMatch(/script|onclick/);
  });

  it("edits with change history, completes actions, archives and restores", async () => {
    await post("action", { title: "Send plan", owner: "Pat", date: "2027-03-01" });
    const p = await request(app).patch(`${R}/action/1`).set(pm).send({ status: "Completed", owner: "Lee" });
    expect(p.body.status).toBe("Completed");
    expect(p.body.fields.completionDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(p.body.overdue).toBe(false);
    const d = await request(app).get(`${R}/action/1`).set(pm);
    expect(d.body.history.map((h: any) => h.field)).toEqual(expect.arrayContaining(["status", "owner", "completionDate"]));
    expect(d.body.history.find((h: any) => h.field === "owner")).toMatchObject({ oldValue: "Pat", newValue: "Lee" });
    expect((await request(app).post(`${R}/action/1/archive`).set(pm)).body.archived).toBe(true);
    expect((await request(app).get(`${R}/action`).set(pm)).body.total).toBe(0);
    expect((await request(app).get(`${R}/action?archived=1`).set(pm)).body.total).toBe(1);
    expect((await request(app).patch(`${R}/action/1`).set(pm).send({ title: "z" })).status).toBe(409);
    expect((await request(app).post(`${R}/action/1/restore`).set(pm)).body.archived).toBe(false);
  });

  it("searches, filters, sorts, comments and exports without formula injection", async () => {
    await post("issue", { title: "Router fault", owner: "Ana", priority: "High" });
    await post("issue", { title: "=cmd|calc", owner: "Bo", priority: "Low", status: "Resolved" });
    const q = (s: string) => request(app).get(`${R}/issue?${s}`).set(pm).then((r) => r.body.items.map((i: any) => i.no));
    expect(await q("q=router")).toEqual([1]);
    expect(await q("status=Resolved")).toEqual([2]);
    expect(await q("owner=bo")).toEqual([2]);
    expect(await q("sort=priority&dir=desc")).toEqual([1, 2]);
    expect((await request(app).post(`${R}/issue/1/comments`).set(pm).send({ body: "Escalated" })).status).toBe(201);
    expect((await request(app).get(`${R}/issue/1`).set(pm)).body.comments[0]).toMatchObject({ body: "Escalated", author: expect.any(String) });
    const csv = await request(app).get(`${R}/issue/export.csv`).set(pm);
    expect(csv.headers["content-type"]).toMatch(/text\/csv/);
    expect(csv.text).toContain("'=cmd|calc");
    expect(csv.text.split("\r\n")[0]).toContain("Severity");
  });

  it("enforces authorization on the backend", async () => {
    expect((await post("risk", { title: "x" }, contrib)).status).toBe(403);
    expect((await post("risk", { title: "x" }, readonly)).status).toBe(404);
    await post("risk", { title: "x" });
    expect((await request(app).get(`${R}/risk`).set(contrib)).status).toBe(200);
    expect((await request(app).post(`${R}/risk/1/comments`).set(contrib).send({ body: "hi" })).status).toBe(403);
    expect((await request(app).get(`${R}/risk`).set(as("portfolio@example.invalid"))).status).toBeLessThan(500);
    expect((await request(app).get(`${R}/risk`)).status).toBe(401);
  });

  it("creates linked actions and decisions from meeting notes without duplicates", async () => {
    const n = await post("meeting_note", { title: "Weekly sync", date: "2027-01-10", description: "<p>Talked</p>", fields: { participants: "A, B" } });
    expect(n.body.code).toBe("M-001");
    const a = await request(app).post(`${R}/meeting_note/1/promote`).set(pm).send({ kind: "action", title: "Order switches", owner: "Cy", date: "2027-01-20" });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ code: "A-001", fields: { sourceNote: 1 } });
    const dup = await request(app).post(`${R}/meeting_note/1/promote`).set(pm).send({ kind: "action", title: "order switches" });
    expect(dup.status).toBe(409);
    expect((await request(app).post(`${R}/meeting_note/1/promote`).set(pm).send({ kind: "decision", title: "Use vendor A" })).body.code).toBe("D-001");
    expect((await request(app).post(`${R}/meeting_note/1/promote`).set(pm).send({ kind: "risk", title: "x" })).status).toBe(400);
    const d = await request(app).get(`${R}/meeting_note/1`).set(pm);
    expect(d.body.linked.map((l: any) => l.code)).toEqual(["A-001", "D-001"]);
  });

  it("shares milestones with the schedule and summarizes the overview", async () => {
    await request(app).patch("/api/projects/PRJ-001").set(pm).send({ startDate: "2027-01-04" });
    await request(app).post("/api/projects/PRJ-001/tasks").set(pm).send({ name: "Go-live", milestone: true });
    const m = await request(app).get(`${R}/milestones`).set(pm);
    expect(m.body.items).toHaveLength(1);
    expect(m.body.items[0]).toMatchObject({ id: "M-001", name: "Go-live", taskNo: 1 });
    await post("risk", { title: "r", fields: { probability: 5, impact: 5 } });
    await post("issue", { title: "i", priority: "Critical" });
    const o = (await request(app).get(`${R}/overview`).set(pm)).body;
    expect(o.risk).toMatchObject({ open: 1, highOrCritical: 1 });
    expect(o.issue).toMatchObject({ open: 1, critical: 1 });
    expect(o.milestone.total).toBe(1);
  });

  it("serves register definitions", async () => {
    const k = await request(app).get("/api/register-kinds").set(pm);
    expect(k.body.map((d: any) => d.key)).toEqual(["risk", "issue", "action", "decision", "change_request", "meeting_note"]);
  });
});
