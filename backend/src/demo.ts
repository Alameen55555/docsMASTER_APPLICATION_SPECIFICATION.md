// Local demo only: in-memory database with synthetic seed data. Data is lost on exit.
import { createApp } from "./app.js";
import { testDb } from "./testutil.js";
import { AI_DISABLED } from "./ai.js";

const port = Number(process.env.PORT ?? 4000);
const db = await testDb();
createApp({
  db,
  auth: { mode: "dev" },
  ai: AI_DISABLED,
  corsOrigins: ["http://localhost:5173"],
}).listen(port, () => console.log(`LIPMP demo API (in-memory, synthetic data) on http://localhost:${port}`));
