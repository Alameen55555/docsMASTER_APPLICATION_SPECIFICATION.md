import { newDb } from "pg-mem";
import { migrate, type Db } from "./db.js";
import { seedDev } from "./seed.js";

export async function testDb(): Promise<Db> {
  const mem = newDb();
  const { Pool } = mem.adapters.createPg();
  const db = new Pool() as unknown as Db;
  await migrate(db);
  await seedDev(db);
  return db;
}

export const as = (email: string) => ({ Authorization: `Bearer dev:${email}` });
