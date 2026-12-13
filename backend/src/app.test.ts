import { describe, it, expect } from "vitest";
import request from "supertest";
import { createApp } from "./app.js";

describe("API", () => {
  const app = createApp();
  it("reports health", async () => {
    const r = await request(app).get("/api/health");
    expect(r.body.status).toBe("ok");
  });
  it("lists and filters projects", async () => {
    const all = await request(app).get("/api/projects");
    expect(all.body.length).toBeGreaterThan(1);
    const f = await request(app).get("/api/projects?q=migration");
    expect(f.body).toHaveLength(1);
  });
  it("creates a project and rejects invalid input", async () => {
    const ok = await request(app).post("/api/projects").send({ name: "New" });
    expect(ok.status).toBe(201);
    const bad = await request(app).post("/api/projects").send({ name: " " });
    expect(bad.status).toBe(400);
  });
  it("returns 404 for unknown project", async () => {
    expect((await request(app).get("/api/projects/NOPE")).status).toBe(404);
  });
});
