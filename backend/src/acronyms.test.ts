import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { createApp } from "./app.js";
import { as, testDb } from "./testutil.js";

let app: ReturnType<typeof createApp>;
beforeEach(async () => {
  app = createApp({ db: await testDb(), auth: { mode: "dev" } });
});
const admin = as("admin@example.invalid");
const pm = as("pm@example.invalid");
const readonly = as("readonly@example.invalid");
const list = (qs = "", who = pm) => request(app).get(`/api/acronyms${qs}`).set(who);
const entry = { acronym: "LTX", fullTerm: "Lumen Test Term", definition: "A Lumen-specific term.", category: "Lumen-specific" };

describe("acronyms", () => {
  it("seeds the required entries for review, alphabetized", async () => {
    const r = await list();
    expect(r.status).toBe(200);
    const names = r.body.items.map((i: { acronym: string }) => i.acronym);
    for (const a of ["PM", "PMO", "PPM", "WBS", "SOW", "SIR", "RAID", "RACI", "KPI", "ECD", "EAC", "ETC", "CPM", "SPI", "CPI", "UAT"]) expect(names).toContain(a);
    expect(names).toEqual([...names].sort((a: string, b: string) => a.localeCompare(b)));
    const sir = r.body.items.find((i: { acronym: string }) => i.acronym === "SIR");
    expect(sir.reviewStatus).toBe("Needs definition");
    expect(r.body.items.find((i: { acronym: string }) => i.acronym === "PM").reviewStatus).toBe("Seeded - needs review");
    expect(r.body.canEdit).toBe(false);
  });

  it("searches and filters by category", async () => {
    expect((await list("?q=critical")).body.items.map((i: { acronym: string }) => i.acronym)).toContain("CPM");
    const cost = (await list("?category=Cost")).body.items.map((i: { acronym: string }) => i.acronym);
    expect(cost.sort()).toEqual(["EAC", "ETC"]);
  });

  it("restricts writes to system administrators and requires login", async () => {
    expect((await request(app).post("/api/acronyms").send(entry)).status).toBe(401);
    expect((await request(app).post("/api/acronyms").set(pm).send(entry)).status).toBe(403);
    expect((await request(app).delete("/api/acronyms/1").set(readonly)).status).toBe(403);
    expect((await list("", readonly)).status).toBe(200);
    expect((await list("", admin)).body.canEdit).toBe(true);
  });

  it("lets an admin add, edit, review and archive Lumen terms", async () => {
    const c = await request(app).post("/api/acronyms").set(admin).send({ ...entry, related: ["PM", "PM"], referenceUrl: "https://example.invalid/ltx" });
    expect(c.status).toBe(201);
    expect(c.body.related).toEqual(["PM"]);
    expect((await request(app).post("/api/acronyms").set(admin).send(entry)).status).toBe(409);
    const u = await request(app).patch(`/api/acronyms/${c.body.id}`).set(admin).send({ definition: "Updated." });
    expect(u.body.definition).toBe("Updated.");
    const seeded = (await list("?q=PMO")).body.items[0];
    const rv = await request(app).post(`/api/acronyms/${seeded.id}/review`).set(admin);
    expect(rv.body.reviewStatus).toBe("Reviewed");
    const sir = (await list("?q=SIR")).body.items.find((i: { acronym: string }) => i.acronym === "SIR");
    expect((await request(app).post(`/api/acronyms/${sir.id}/review`).set(admin)).status).toBe(409);
    expect((await request(app).delete(`/api/acronyms/${c.body.id}`).set(admin)).status).toBe(204);
    expect((await list("?q=LTX")).body.items).toHaveLength(0);
    expect((await request(app).patch(`/api/acronyms/${c.body.id}`).set(admin).send({ definition: "x" })).status).toBe(404);
  });

  it("validates input", async () => {
    const bad = (b: object) => request(app).post("/api/acronyms").set(admin).send(b);
    expect((await bad({ ...entry, acronym: "" })).status).toBe(400);
    expect((await bad({ ...entry, referenceUrl: "javascript:alert(1)" })).status).toBe(400);
    expect((await bad({ ...entry, related: "PM" })).status).toBe(400);
  });
});
