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
const P = "/api/projects/PRJ-001";
const preview = (b: object, who = pm) => request(app).post(`${P}/reports/preview`).set(who).send(b);
const create = (b: object, who = pm) => request(app).post(`${P}/reports`).set(who).send(b);

describe("report catalog and validation", () => {
  it("lists nine report types, marking the unbuilt one unavailable", async () => {
    const r = await request(app).get("/api/report-types").set(pm);
    expect(r.body.types.map((t: { key: string }) => t.key)).toHaveLength(9);
    expect(r.body.types.find((t: { key: string }) => t.key === "portfolio").available).toBe(false);
    expect((await preview({ type: "portfolio" })).status).toBe(400);
  });

  it("rejects bad input", async () => {
    expect((await preview({ type: "nope" })).status).toBe(400);
    expect((await preview({ type: "executive_status", sections: [{ key: "bogus" }] })).status).toBe(400);
    expect((await preview({ type: "executive_status", sections: [{ key: "risks" }, { key: "risks" }] })).status).toBe(400);
    expect((await preview({ type: "executive_status", sections: [{ key: "risks", narrative: "x" }] })).status).toBe(400);
    expect((await create({ type: "executive_status" })).status).toBe(400);
  });
});

describe("preview reads shared registers and flags gaps", () => {
  it("includes registers, honours order and flags missing narrative and finances", async () => {
    await request(app).post(`${P}/registers/risk`).set(pm).send({ title: "Vendor slip", fields: { probability: 4, impact: 4 }, date: "2020-01-01" });
    await request(app).post(`${P}/registers/action`).set(pm).send({ title: "Late action", date: "2020-01-01", owner: "Sam" });
    const r = await preview({ type: "detailed_status", sections: [{ key: "finances" }, { key: "management_attention", narrative: "<p>Hello</p><script>x()</script>" }, { key: "risks" }, { key: "executive_summary" }] });
    expect(r.status).toBe(200);
    const s = r.body.sections;
    expect(s.map((x: { key: string }) => x.key)).toEqual(["finances", "management_attention", "risks", "executive_summary"]);
    expect(s[0].missing[0]).toMatch(/Financial data/);
    expect(s[1].html).not.toContain("<script");
    expect(JSON.stringify(s[1].tables)).toMatch(/Risk R-001 \(Critical\)/);
    expect(JSON.stringify(s[1].tables)).toMatch(/Overdue action A-001/);
    expect(s[2].tables[0].rows[0][0]).toBe("R-001");
    expect(s[3].missing.join()).toMatch(/narrative/);
  });

  it("escapes record text in generated HTML", async () => {
    await request(app).post(`${P}/registers/issue`).set(pm).send({ title: "<img src=x onerror=alert(1)>" });
    const r = await preview({ type: "risk_issue" });
    const html = r.body.sections.map((x: { html: string }) => x.html).join("");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });
});

describe("saved reports, versions, publishing and export", () => {
  it("freezes versions, requires review to publish, and exports", async () => {
    const c = await create({ title: "Weekly", type: "executive_status", sections: [{ key: "executive_summary", narrative: "<p>All good</p>" }, { key: "milestones" }] });
    expect(c.status).toBe(201);
    expect(c.body.code).toBe("RPT-001");
    await request(app).post(`${P}/registers/risk`).set(pm).send({ title: "Later risk" });
    const v2 = await request(app).post(`${P}/reports/1/versions`).set(pm).send({ sections: [{ key: "risks" }] });
    expect(v2.body.version).toBe(2);
    const v1 = await request(app).get(`${P}/reports/1/versions/1`).set(pm);
    expect(v1.body.status).toBe("Draft");
    expect(v1.body.sections.map((s: { key: string }) => s.key)).toEqual(["executive_summary", "milestones"]);
    const v2d = await request(app).get(`${P}/reports/1/versions/2`).set(pm);
    expect(JSON.stringify(v2d.body.sections)).toContain("Later risk");
    expect(JSON.stringify(v1.body.sections)).not.toContain("Later risk");

    expect((await request(app).post(`${P}/reports/1/versions/1/publish`).set(pm).send({})).status).toBe(400);
    const pub = await request(app).post(`${P}/reports/1/versions/1/publish`).set(pm).send({ reviewed: true });
    expect(pub.body.status).toBe("Published");
    expect((await request(app).post(`${P}/reports/1/versions/1/publish`).set(pm).send({ reviewed: true })).status).toBe(409);

    const list = await request(app).get(`${P}/reports`).set(pm);
    expect(list.body[0]).toMatchObject({ code: "RPT-001", versions: 2 });

    const doc = await request(app).get(`${P}/reports/1/versions/1/export/doc`).set(pm);
    expect(doc.headers["content-type"]).toMatch(/msword/);
    expect(doc.headers["content-disposition"]).toMatch(/\.doc/);
    expect(doc.text).toContain("All good");
    const csv = await request(app).get(`${P}/reports/1/versions/2/export/csv`).set(pm);
    expect(csv.text).toContain("Later risk");
    expect((await request(app).get(`${P}/reports/1/versions/1/export/pdf`).set(pm)).status).toBe(404);
    expect((await request(app).get(`${P}/reports/9`).set(pm)).status).toBe(404);
  });

  it("saves and deletes templates, rejecting duplicate names", async () => {
    const body = { name: "My layout", type: "risk_issue", sections: [{ key: "issues" }, { key: "risks" }] };
    const a = await request(app).post(`${P}/report-templates`).set(pm).send(body);
    expect(a.status).toBe(201);
    expect(a.body[0].sections).toEqual(["issues", "risks"]);
    expect((await request(app).post(`${P}/report-templates`).set(pm).send(body)).status).toBe(409);
    const d = await request(app).delete(`${P}/report-templates/${a.body[0].id}`).set(pm);
    expect(d.body).toEqual([]);
  });
});

describe("authorization", () => {
  it("lets readers view and preview but not save; hides the project from outsiders", async () => {
    expect((await preview({ type: "milestones" }, contrib)).status).toBe(200);
    expect((await create({ title: "X", type: "milestones" }, contrib)).status).toBe(403);
    expect((await request(app).post(`${P}/report-templates`).set(contrib).send({ name: "t", type: "milestones" })).status).toBe(403);
    expect((await preview({ type: "milestones" }, readonly)).status).toBe(404);
    expect((await request(app).post(`${P}/reports/preview`).send({ type: "milestones" })).status).toBe(401);
  });
});
