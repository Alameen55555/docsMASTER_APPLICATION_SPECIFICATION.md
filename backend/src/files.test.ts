import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { createApp } from "./app.js";
import { as, testDb } from "./testutil.js";

let app: ReturnType<typeof createApp>;
beforeEach(async () => {
  app = createApp({ db: await testDb(), auth: { mode: "dev" } });
});
const pm = as("pm@example.invalid");
const readonly = as("readonly@example.invalid");
const F = "/api/projects/PRJ-001/files";
const b64 = (s: string) => Buffer.from(s).toString("base64");

describe("section files", () => {
  it("uploads, lists, downloads and deletes", async () => {
    const up = await request(app).post(F).set(pm).send({ section: "execution:action", name: "plan.txt", content: b64("hello") });
    expect(up.status).toBe(201);
    const list = await request(app).get(`${F}?section=execution:action`).set(pm);
    expect(list.body).toMatchObject([{ name: "plan.txt", size: 5, uploadedBy: expect.any(String) }]);
    expect((await request(app).get(`${F}?section=other`).set(pm)).body).toEqual([]);
    const dl = await request(app).get(`${F}/${up.body.id}`).set(pm).buffer(true).parse((r, cb) => { const c: Buffer[] = []; r.on("data", (d) => c.push(d)); r.on("end", () => cb(null, Buffer.concat(c))); });
    expect(dl.headers["content-disposition"]).toMatch(/attachment/);
    expect(dl.body.toString()).toBe("hello");
    expect((await request(app).delete(`${F}/${up.body.id}`).set(pm)).status).toBe(204);
    expect((await request(app).get(`${F}?section=execution:action`).set(pm)).body).toEqual([]);
  });

  it("rejects bad types, oversize files and read-only uploaders", async () => {
    const send = (b: object, who = pm) => request(app).post(F).set(who).send(b);
    expect((await send({ section: "x", name: "evil.exe", content: b64("a") })).status).toBe(400);
    expect((await send({ section: "x", name: "page.html", content: b64("a") })).status).toBe(400);
    expect((await send({ section: "bad section!", name: "a.txt", content: b64("a") })).status).toBe(400);
    expect((await send({ section: "x", name: "big.txt", content: Buffer.alloc(2 * 1024 * 1024 + 1).toString("base64") })).status).toBe(413);
    expect([403, 404]).toContain((await send({ section: "x", name: "a.txt", content: b64("a") }, readonly)).status);
  });
});
