import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { generateKeyPair, SignJWT, exportJWK, createLocalJWKSet } from "jose";
import { createApp } from "./app.js";
import { loadAuthConfig } from "./auth.js";
import { migrate } from "./db.js";
import { as, testDb } from "./testutil.js";

let app: ReturnType<typeof createApp>;
let db: Awaited<ReturnType<typeof testDb>>;
beforeEach(async () => {
  db = await testDb();
  app = createApp({ db, auth: { mode: "dev" } });
});

describe("migrations", () => {
  it("are idempotent", async () => {
    await migrate(db);
    const r = await db.query<{ n: number }>(`SELECT count(*) AS n FROM roles`);
    expect(Number(r.rows[0].n)).toBe(6);
  });
});

describe("authentication", () => {
  it("rejects missing and invalid tokens", async () => {
    expect((await request(app).get("/api/projects")).status).toBe(401);
    expect((await request(app).get("/api/projects").set("Authorization", "Bearer dev:nobody@x.y")).status).toBe(401);
    expect((await request(app).get("/api/projects").set("Authorization", "Bearer garbage")).status).toBe(401);
  });
  it("keeps health public and returns the current user", async () => {
    expect((await request(app).get("/api/health")).status).toBe(200);
    const me = await request(app).get("/api/me").set(as("pm@example.invalid"));
    expect(me.body.role).toBe("Project Manager");
  });
  it("refuses dev mode in production and requires Entra config otherwise", () => {
    expect(() => loadAuthConfig({ AUTH_MODE: "dev", NODE_ENV: "production" })).toThrow();
    expect(() => loadAuthConfig({})).toThrow();
  });
  it("hides dev users outside dev mode", async () => {
    const { publicKey } = await generateKeyPair("RS256");
    const jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: "k", alg: "RS256" }] });
    const a = createApp({ db, auth: { mode: "entra", tenantId: "t", clientId: "c", jwks } });
    expect((await request(a).get("/api/auth/dev-users")).status).toBe(404);
  });
});

describe("Entra token validation", () => {
  it("accepts a valid token, provisions a read-only user, and rejects wrong audience", async () => {
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: "k", alg: "RS256" }] });
    const a = createApp({ db, auth: { mode: "entra", tenantId: "t", clientId: "c", jwks, issuer: "https://issuer/t" } });
    const sign = (aud: string) =>
      new SignJWT({ oid: "oid-1", preferred_username: "new.user@example.invalid", name: "New User" })
        .setProtectedHeader({ alg: "RS256", kid: "k" })
        .setIssuer("https://issuer/t").setAudience(aud).setExpirationTime("5m").sign(privateKey);
    const ok = await request(a).get("/api/me").set("Authorization", `Bearer ${await sign("c")}`);
    expect(ok.status).toBe(200);
    expect(ok.body.role).toBe("Read-Only User");
    const bad = await request(a).get("/api/me").set("Authorization", `Bearer ${await sign("other")}`);
    expect(bad.status).toBe(401);
  });
});

describe("project authorization", () => {
  it("scopes list and read to membership; admins see all", async () => {
    expect((await request(app).get("/api/projects").set(as("readonly@example.invalid"))).body).toHaveLength(0);
    expect((await request(app).get("/api/projects").set(as("pm@example.invalid"))).body).toHaveLength(2);
    expect((await request(app).get("/api/projects").set(as("admin@example.invalid"))).body).toHaveLength(2);
    expect((await request(app).get("/api/projects/PRJ-001").set(as("readonly@example.invalid"))).status).toBe(404);
    expect((await request(app).get("/api/projects/PRJ-002").set(as("contrib@example.invalid"))).status).toBe(404);
  });
  it("lets contributors read but not write", async () => {
    expect((await request(app).get("/api/projects/PRJ-001").set(as("contrib@example.invalid"))).status).toBe(200);
    const w = await request(app).patch("/api/projects/PRJ-001").set(as("contrib@example.invalid")).send({ progress: 50 });
    expect(w.status).toBe(403);
  });
  it("restricts creation by global role", async () => {
    expect((await request(app).post("/api/projects").set(as("readonly@example.invalid")).send({ name: "X" })).status).toBe(403);
    expect((await request(app).post("/api/projects").set(as("contrib@example.invalid")).send({ name: "X" })).status).toBe(403);
  });
});

describe("project lifecycle", () => {
  it("creates, updates, validates, audits and archives", async () => {
    const pm = as("pm@example.invalid");
    const c = await request(app).post("/api/projects").set(pm).send({ name: "New Proj" });
    expect(c.status).toBe(201);
    expect(c.body.manager).toBe("Jordan Lee");
    const id = c.body.id;
    expect((await request(app).post("/api/projects").set(pm).send({ name: " " })).status).toBe(400);
    expect((await request(app).patch(`/api/projects/${id}`).set(pm).send({ progress: 101 })).status).toBe(400);
    expect((await request(app).patch(`/api/projects/${id}`).set(pm).send({ status: "Bogus" })).status).toBe(400);
    const u = await request(app).patch(`/api/projects/${id}`).set(pm).send({ status: "Planning", progress: 10 });
    expect(u.body.status).toBe("Planning");
    expect((await request(app).get("/api/projects?q=new").set(pm)).body).toHaveLength(1);
    expect((await request(app).delete(`/api/projects/${id}`).set(pm)).status).toBe(204);
    expect((await request(app).get(`/api/projects/${id}`).set(pm)).status).toBe(404);
    const a = await db.query<{ action: string }>(`SELECT action FROM audit_events WHERE entity_id = $1 ORDER BY id`, [id]);
    expect(a.rows.map((r) => r.action)).toEqual(["create", "update", "archive"]);
  });
  it("manages members and blocks non-managers from changing them", async () => {
    const pm = as("pm@example.invalid");
    const users = (await request(app).get("/api/auth/dev-users")).body as { id: number; email: string }[];
    const ro = users.find((u) => u.email === "readonly@example.invalid")!;
    const put = await request(app).put(`/api/projects/PRJ-001/members/${ro.id}`).set(pm).send({ memberRole: "Reader" });
    expect(put.status).toBe(200);
    expect((await request(app).get("/api/projects/PRJ-001").set(as("readonly@example.invalid"))).status).toBe(200);
    const esc = await request(app).put(`/api/projects/PRJ-001/members/${ro.id}`).set(as("readonly@example.invalid")).send({ memberRole: "Manager" });
    expect(esc.status).toBe(403);
    expect((await request(app).delete(`/api/projects/PRJ-001/members/${ro.id}`).set(pm)).status).toBe(204);
    expect((await request(app).get("/api/projects/PRJ-001").set(as("readonly@example.invalid"))).status).toBe(404);
  });
});
