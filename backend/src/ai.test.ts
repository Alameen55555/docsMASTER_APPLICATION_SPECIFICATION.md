import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { createApp } from "./app.js";
import { loadAiConfig, localRulesProvider } from "./ai.js";
import { as, testDb } from "./testutil.js";

const pm = as("pm@example.invalid");
const contrib = as("contrib@example.invalid");
const readonly = as("readonly@example.invalid");
const D = "/api/projects/PRJ-001/ai/drafts";
let app: ReturnType<typeof createApp>;
let off: ReturnType<typeof createApp>;

beforeEach(async () => {
  const db = await testDb();
  app = createApp({ db, auth: { mode: "dev" }, ai: loadAiConfig({ AI_ENABLED: "true", AI_PROVIDER: "local-rules" }) });
  off = createApp({ db, auth: { mode: "dev" } });
});
const gen = (kind: string, who = pm) => request(app).post(D).set(who).send({ kind });

describe("AI configuration", () => {
  it("is disabled by default and rejects unapproved providers", async () => {
    expect(loadAiConfig({}).enabled).toBe(false);
    expect(loadAiConfig({ AI_ENABLED: "true" }).enabled).toBe(false);
    const c = loadAiConfig({ AI_ENABLED: "true", AI_PROVIDER: "some-external-model" });
    expect(c.enabled).toBe(false);
    expect(c.reason).toMatch(/not an approved/);
    expect(localRulesProvider.external).toBe(false);
    const s = await request(off).get("/api/ai/status").set(pm);
    expect(s.body).toMatchObject({ enabled: false, provider: null });
    expect((await request(off).post(D).set(pm).send({ kind: "status" })).status).toBe(503);
    expect((await request(app).get("/api/ai/status").set(pm)).body).toMatchObject({ enabled: true, provider: "local-rules", external: false });
  });
});

describe("AI drafts", () => {
  it("builds a sourced draft from project records and flags missing data", async () => {
    await request(app).post("/api/projects/PRJ-001/registers/risk").set(pm).send({ title: "Vendor delay", date: "2020-01-01", fields: { probability: 3, impact: 4 } });
    await request(app).post("/api/projects/PRJ-001/registers/issue").set(pm).send({ title: "Outage", owner: "Sam", priority: "Critical" });
    const r = await gen("status");
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: "Draft", code: "AI-001", provider: "local-rules" });
    expect(r.body.notice).toMatch(/Not approved/);
    const src = r.body.paragraphs.flatMap((p: { sources: string[] }) => p.sources);
    expect(src).toEqual(expect.arrayContaining(["PRJ-001", "R-001", "I-001"]));
    expect(r.body.paragraphs.every((p: { sources: string[] }) => p.sources.length > 0)).toBe(true);
    expect(r.body.missing.join(" ")).toMatch(/R-001/);
    expect(r.body.missing.join(" ")).toMatch(/No action items are recorded/);
  });

  it("does not invent content when there are no records", async () => {
    const r = await gen("actions");
    expect(r.body.paragraphs).toEqual([]);
    expect(r.body.missing[0]).toMatch(/nothing can be summarized/);
  });

  it("enforces permissions, project isolation and validation", async () => {
    expect((await request(app).post(D).send({ kind: "status" })).status).toBe(401);
    expect((await gen("status", readonly)).status).toBe(404);
    expect((await gen("bogus")).status).toBe(400);
    expect((await request(app).post("/api/projects/PRJ-002/ai/drafts").set(contrib).send({ kind: "status" })).status).toBe(404);
    await gen("status");
    expect((await request(app).get(D).set(readonly)).status).toBe(404);
  });

  it("requires human review; approval records reviewer and edits, and is final", async () => {
    await request(app).post("/api/projects/PRJ-001/registers/risk").set(pm).send({ title: "Vendor delay" });
    await gen("risks");
    const rej = await request(app).post(`${D}/1/review`).set(pm).send({ decision: "reject" });
    expect(rej.status).toBe(400);
    const ok = await request(app).post(`${D}/1/review`).set(pm).send({ decision: "approve", paragraphs: ["Edited wording."] });
    expect(ok.body).toMatchObject({ status: "Approved", humanEdited: true });
    expect(ok.body.paragraphs[0].sources.length).toBeGreaterThan(0);
    expect(ok.body.reviewedBy).toBeTruthy();
    expect((await request(app).post(`${D}/1/review`).set(pm).send({ decision: "reject", note: "x" })).status).toBe(409);
    await gen("risks");
    const rj = await request(app).post(`${D}/2/review`).set(pm).send({ decision: "reject", note: "Wrong scope" });
    expect(rj.body).toMatchObject({ status: "Rejected", reviewNote: "Wrong scope" });
    expect((await request(app).get(D).set(pm)).body).toHaveLength(2);
  });
});
