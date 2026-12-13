import pg from "pg";
import { createApp } from "./app.js";
import { loadAuthConfig } from "./auth.js";
import { migrate } from "./db.js";
import { seedDev } from "./seed.js";
import { loadAiConfig } from "./ai.js";

const auth = loadAuthConfig(process.env);
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required (see README.md)");

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
await migrate(pool);
if (auth.mode === "dev") await seedDev(pool);

const port = Number(process.env.PORT ?? 4000);
createApp({ db: pool, auth, ai: loadAiConfig(process.env) }).listen(port, () => console.log(`LIPMP API (${auth.mode} auth) on http://localhost:${port}`));
