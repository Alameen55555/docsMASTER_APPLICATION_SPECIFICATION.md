import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { createApp } from "./app.js";
import { as, testDb } from "./testutil.js";

let app: ReturnType<typeof createApp>;
beforeEach(async () => {
  app = createApp({ db: await testDb(), auth: { mode: "dev" } });
});
const pm = as("pm@example.invalid");
const admin = as("admin@example.invalid");
const contrib = as("contrib@example.invalid");
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);

describe("sections", () => {
  it("sanitizes rich text and enforces version conflicts", async () => {
    const dirty = '<p onclick="x()">Hi</p><script>alert(1)</script><a href="javascript:alert(1)">l</a>';
    const a = await request(app).put("/api/projects/PRJ-001/sections/charter").set(pm).send({ content: dirty, version: 0 });
    expect(a.status).toBe(200);
    expect(a.body.content).not.toMatch(/script|onclick|javascript/);
    expect(a.body.version).toBe(1);
    const stale = await request(app).put("/api/projects/PRJ-001/sections/charter").set(pm).send({ content: "<p>x</p>", version: 0 });
    expect(stale.status).toBe(409);
    const ok = await request(app).put("/api/projects/PRJ-001/sections/charter").set(pm).send({ content: "<p>y</p>", version: 1 });
    expect(ok.body.version).toBe(2);
  });
  it("is scoped to project access", async () => {
    expect((await request(app).get("/api/projects/PRJ-002/sections").set(contrib)).status).toBe(404);
    expect((await request(app).put("/api/projects/PRJ-001/sections/scope").set(contrib).send({ content: "x" })).status).toBe(403);
    expect((await request(app).put("/api/projects/PRJ-001/sections/nope").set(pm).send({ content: "x" })).status).toBe(404);
  });
});

describe("project info", () => {
  it("validates and stores new fields", async () => {
    const r = await request(app).patch("/api/projects/PRJ-001").set(pm).send({ sponsor: "S. Sponsor", priority: "High", startDate: "2027-01-01", targetDate: "2027-06-30", scope: "<p>ok</p><script>x</script>" });
    expect(r.status).toBe(200);
    expect(r.body.priority).toBe("High");
    expect(r.body.scope).toBe("<p>ok</p>");
    expect((await request(app).patch("/api/projects/PRJ-001").set(pm).send({ startDate: "2027-07-01", targetDate: "2027-06-30" })).status).toBe(400);
    expect((await request(app).patch("/api/projects/PRJ-001").set(pm).send({ priority: "Huge" })).status).toBe(400);
  });
});

describe("About image", () => {
  it("is admin-only, validated, and restorable", async () => {
    const put = (u: object, body: Buffer) => request(app).put("/api/about/image").set(u).set("Content-Type", "application/octet-stream").send(body);
    expect((await put(pm, PNG)).status).toBe(403);
    expect((await put(admin, Buffer.from("not an image"))).status).toBe(415);
    expect((await put(admin, Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]))).status).toBe(413);
    expect((await put(admin, PNG)).status).toBe(200);
    const img = await request(app).get("/api/about/image").set(pm);
    expect(img.headers["content-type"]).toBe("image/png");
    expect((await request(app).delete("/api/about/image?mode=remove").set(admin)).status).toBe(200);
    expect((await request(app).get("/api/about/image/meta").set(pm)).body.state).toBe("removed");
    expect((await request(app).delete("/api/about/image?mode=restore").set(admin)).status).toBe(200);
    expect((await request(app).get("/api/about/image/meta").set(pm)).body.state).toBe("default");
    expect((await request(app).delete("/api/about/image?mode=restore").set(pm)).status).toBe(403);
  });
});

describe("authorization and baselines", () => {
  it("keeps authorization history and immutable baselines", async () => {
    expect((await request(app).get("/api/projects/PRJ-001/authorization").set(pm)).body.current).toBe("Pending");
    await request(app).post("/api/projects/PRJ-001/authorization").set(pm).send({ status: "Rejected", note: "n" });
    const r = await request(app).post("/api/projects/PRJ-001/authorization").set(pm).send({ status: "Approved" });
    expect(r.body.current).toBe("Approved");
    expect(r.body.history).toHaveLength(2);
    expect((await request(app).post("/api/projects/PRJ-001/authorization").set(pm).send({ status: "Maybe" })).status).toBe(400);

    const b1 = await request(app).post("/api/projects/PRJ-001/baselines").set(pm).send({ name: "Baseline 1" });
    expect(b1.status).toBe(201);
    await request(app).patch("/api/projects/PRJ-001").set(pm).send({ sponsor: "Changed" });
    const b2 = await request(app).post("/api/projects/PRJ-001/baselines").set(pm).send({ name: "Baseline 2" });
    expect(b2.body.map((b: { version: number }) => b.version)).toEqual([1, 2]);
    const snap = await request(app).get("/api/projects/PRJ-001/baselines/1").set(pm);
    expect(snap.body.project.sponsor).not.toBe("Changed");
    expect((await request(app).put("/api/projects/PRJ-001/baselines/1").set(pm).send({})).status).toBe(404);
    expect((await request(app).delete("/api/projects/PRJ-001/baselines/1").set(pm)).status).toBe(404);
  });
});

describe("stakeholders", () => {
  it("supports CRUD within project scope", async () => {
    const c = await request(app).post("/api/projects/PRJ-001/stakeholders").set(pm).send({ name: "A", role: "Sponsor", influence: "High" });
    expect(c.status).toBe(201);
    const p = await request(app).patch(`/api/projects/PRJ-001/stakeholders/${c.body.id}`).set(pm).send({ role: "Owner" });
    expect(p.body.role).toBe("Owner");
    expect((await request(app).post("/api/projects/PRJ-001/stakeholders").set(contrib).send({ name: "B", role: "R" })).status).toBe(403);
    expect((await request(app).delete(`/api/projects/PRJ-002/stakeholders/${c.body.id}`).set(pm)).status).toBe(404);
    expect((await request(app).delete(`/api/projects/PRJ-001/stakeholders/${c.body.id}`).set(pm)).status).toBe(204);
    expect((await request(app).get("/api/projects/PRJ-001/stakeholders").set(pm)).body).toHaveLength(0);
  });
});
