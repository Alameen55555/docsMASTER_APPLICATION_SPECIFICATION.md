import { describe, it, expect } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "./app.js";
import { compute, type TaskInput } from "./engine.js";
import { loadRuntimeConfig, rateLimit } from "./hardening.js";
import { as, testDb } from "./testutil.js";

const mk = async (extra: object = {}) => createApp({ db: await testDb(), auth: { mode: "dev" }, ...extra });

describe("transport hardening", () => {
  it("sets security headers and hides the framework", async () => {
    const r = await request(await mk()).get("/api/health");
    expect(r.headers["x-content-type-options"]).toBe("nosniff");
    expect(r.headers["x-frame-options"]).toBe("DENY");
    expect(r.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(r.headers["x-powered-by"]).toBeUndefined();
  });

  it("reports readiness from a real database query", async () => {
    expect((await request(await mk()).get("/api/ready")).body).toEqual({ status: "ready" });
    const broken = createApp({ db: { query: async () => { throw new Error("down"); } }, auth: { mode: "dev" } });
    expect((await request(broken).get("/api/ready")).status).toBe(503);
  });

  it("rate limits per client and resets after the window", async () => {
    let t = 0;
    const mw = rateLimit({ max: 2, windowMs: 1000, now: () => t });
    const run = () => { let code = 200; mw({ ip: "1.1.1.1" } as never, { setHeader() {}, status(c: number) { code = c; return { json() {} }; } } as never, () => {}); return code; };
    expect([run(), run(), run()]).toEqual([200, 200, 429]);
    t = 1001;
    expect(run()).toBe(200);
    const app = await mk({ rateLimitPerMin: 2 });
    const codes = [] as number[];
    for (let i = 0; i < 3; i++) codes.push((await request(app).get("/api/health")).status);
    expect(codes).toEqual([200, 200, 429]);
  });
});

describe("runtime configuration", () => {
  it("validates required production settings", () => {
    expect(() => loadRuntimeConfig({})).toThrow(/DATABASE_URL/);
    expect(() => loadRuntimeConfig({ DATABASE_URL: "x", NODE_ENV: "production" })).toThrow(/CORS_ORIGINS/);
    expect(() => loadRuntimeConfig({ DATABASE_URL: "x", CORS_ORIGINS: "*" })).toThrow(/explicit/);
    expect(() => loadRuntimeConfig({ DATABASE_URL: "x", PORT: "abc" })).toThrow(/PORT/);
    const c = loadRuntimeConfig({ DATABASE_URL: "x", NODE_ENV: "production", CORS_ORIGINS: "https://a.example, https://b.example" });
    expect(c.corsOrigins).toEqual(["https://a.example", "https://b.example"]);
    expect(c.dbSsl).toBe(true);
    expect(loadRuntimeConfig({ DATABASE_URL: "x" }).dbSsl).toBe(false);
  });
});

describe("authorization sweep", () => {
  it("every API route except the public ones rejects unauthenticated requests", async () => {
    const app = await mk();
    const stack = (app as Express & { _router: { stack: { route?: { path: string; methods: Record<string, boolean> } }[] } })._router.stack;
    const PUBLIC = new Set(["/api/health", "/api/ready", "/api/auth/config", "/api/auth/dev-users"]);
    const routes = stack.filter((l) => l.route).flatMap((l) => Object.keys(l.route!.methods).map((m) => ({ m, path: l.route!.path })));
    const guarded = routes.filter((r) => r.path.startsWith("/api") && !PUBLIC.has(r.path));
    expect(guarded.length).toBeGreaterThan(80);
    for (const r of guarded) {
      const res = await (request(app) as unknown as Record<string, (p: string) => request.Test>)[r.m](r.path.replace(/:\w+/g, "1"));
      expect(res.status, `${r.m.toUpperCase()} ${r.path}`).toBe(401);
    }
  });

  it("rejects malformed and forged credentials", async () => {
    const app = await mk();
    for (const h of ["Bearer", "Basic abc", "Bearer dev:nobody@example.invalid", "Bearer not-a-jwt"]) {
      expect((await request(app).get("/api/me").set("Authorization", h)).status).toBe(401);
    }
    expect((await request(app).get("/api/me").set(as("pm@example.invalid"))).status).toBe(200);
  });
});

describe("scheduling performance", () => {
  it("recalculates 2,000 chained tasks well within an interactive budget", () => {
    const tasks: TaskInput[] = Array.from({ length: 2000 }, (_, i) => ({
      no: i + 1, parentNo: null, position: i + 1, duration: 3, start: null, mode: "auto", milestone: false, percent: 0,
      deps: i === 0 ? [] : [{ predecessor: i, type: "FS", lag: 0 }],
    }));
    const t0 = performance.now();
    const r = compute(tasks, { workdays: [1, 2, 3, 4, 5], holidays: [] }, { projectStart: "2027-01-04", today: "2027-01-04" });
    const ms = performance.now() - t0;
    expect(r.ok).toBe(true);
    expect(ms).toBeLessThan(2000);
  });
});
