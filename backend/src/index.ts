import pg from "pg";
import { createApp } from "./app.js";
import { loadAuthConfig } from "./auth.js";
import { migrate } from "./db.js";
import { seedDev } from "./seed.js";
import { loadAiConfig } from "./ai.js";
import { loadRuntimeConfig } from "./hardening.js";

const auth = loadAuthConfig(process.env);
const cfg = loadRuntimeConfig(process.env);

const pool = new pg.Pool({ connectionString: cfg.databaseUrl, ssl: cfg.dbSsl ? { rejectUnauthorized: true } : undefined });
await migrate(pool);
if (auth.mode === "dev") await seedDev(pool);

const server = createApp({
  db: pool, auth, ai: loadAiConfig(process.env), corsOrigins: cfg.corsOrigins, rateLimitPerMin: cfg.rateLimitPerMin, trustProxy: cfg.trustProxy,
}).listen(cfg.port, () => console.log(`LIPMP API (${auth.mode} auth) on http://localhost:${cfg.port}`));

const shutdown = () => {
  server.close(() => void pool.end().finally(() => process.exit(0)));
  setTimeout(() => process.exit(1), 10_000).unref();
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);