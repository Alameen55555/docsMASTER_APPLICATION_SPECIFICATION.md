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
const contrib = as("contrib@example.invalid");
const readonly = as("readonly@example.invalid");
const get = (q: string, who = admin) => request(app).get(`/api/portfolio${q}`).set(who);

async function addProject() {
  const r = await request(app).post("/api/projects").set(admin).send({ name: "Admin Only Project", customer: "Sample Agency C" });
  await request(app).patch(`/api/projects/${r.body.id}`).set(admin).send({ portfolioName: "North", programName: "Prog X", status: "Execution", health: "Red" });
  return r.body.id as string;
}

describe("portfolio dashboard", () => {
  it("rolls up projects, registers and the schedule", async () => {
    await request(app).post("/api/projects/PRJ-001/registers/risk").set(pm).send({ title: "Big", fields: { probability: 5, impact: 5 } });
    await request(app).post("/api/projects/PRJ-001/registers/issue").set(pm).send({ title: "Down", priority: "Critical" });
    await request(app).post("/api/projects/PRJ-001/registers/action").set(pm).send({ title: "Late", date: "2020-01-01" });
    const r = await get("");
    expect(r.status).toBe(200);
    expect(r.body.summary).toMatchObject({ projects: 2, active: 2, openRisks: 1, highRisks: 1, criticalIssues: 1, overdueActions: 1 });
    expect(r.body.summary.byHealth).toEqual({ Green: 1, Yellow: 1, Red: 0 });
    expect(r.body.summary.managers).toEqual([{ name: "Jordan Lee", projects: 2 }]);
    const p1 = r.body.projects.find((p: { id: string }) => p.id === "PRJ-001");
    expect(p1).toMatchObject({ openRisks: 1, criticalIssues: 1, overdueActions: 1, manager: "Jordan Lee" });
    expect(r.body.hierarchy[0]).toMatchObject({ portfolio: "(Unassigned)" });
    expect(r.body.options.customer).toEqual(["Sample Agency A", "Sample Agency B"]);
  });

  it("builds the portfolio > program > project hierarchy and filters", async () => {
    const id = await addProject();
    const all = await get("");
    expect(all.body.summary.projects).toBe(3);
    expect(all.body.hierarchy.map((h: { portfolio: string }) => h.portfolio)).toEqual(["(Unassigned)", "North"]);
    expect(all.body.hierarchy[1].programs[0]).toMatchObject({ program: "Prog X", projects: [id] });
    expect((await get("?health=Red")).body.projects.map((p: { id: string }) => p.id)).toEqual([id]);
    expect((await get("?portfolio=North&program=Prog%20X")).body.summary.projects).toBe(1);
    expect((await get("?customer=Sample%20Agency%20B")).body.projects[0].id).toBe("PRJ-002");
    expect((await get("?q=migration")).body.projects).toHaveLength(1);
    expect((await get("?status=Planning")).body.summary.projects).toBe(1);
    expect((await get("?manager=Jordan%20Lee")).body.summary.projects).toBe(2);
  });

  it("validates date filters", async () => {
    expect((await get("?from=2026-13-40")).status).toBe(400);
    expect((await get("?from=2026-05-01&to=2026-01-01")).status).toBe(400);
    expect((await get("?from=2000-01-01&to=2100-01-01")).status).toBe(200);
  });

  it("enforces data-level access in the backend", async () => {
    await addProject();
    expect((await get("", pm)).body.projects.map((p: { id: string }) => p.id)).toEqual(["PRJ-001", "PRJ-002"]);
    expect((await get("", contrib)).body.projects.map((p: { id: string }) => p.id)).toEqual(["PRJ-001"]);
    const ro = await get("", readonly);
    expect(ro.body.projects).toEqual([]);
    expect(ro.body.options.customer).toEqual([]);
    expect((await request(app).get("/api/portfolio")).status).toBe(401);
    const csv = await request(app).get("/api/portfolio/export.csv").set(contrib);
    expect(csv.text).toContain("PRJ-001");
    expect(csv.text).not.toContain("Admin Only");
  });

  it("exports the filtered list as CSV", async () => {
    await addProject();
    const csv = await request(app).get("/api/portfolio/export.csv?health=Red").set(admin);
    expect(csv.headers["content-type"]).toMatch(/csv/);
    const lines = csv.text.trim().split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("Admin Only Project");
  });
});
