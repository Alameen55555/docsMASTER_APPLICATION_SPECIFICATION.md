import type { Db, RoleName } from "./db.js";

// Synthetic users and projects only. Never load real customer data here.
export const SEED_USERS: { email: string; name: string; role: RoleName }[] = [
  { email: "admin@example.invalid", name: "Alex Admin", role: "System Administrator" },
  { email: "portfolio@example.invalid", name: "Pat Portfolio", role: "Portfolio Administrator" },
  { email: "pm@example.invalid", name: "Jordan Lee", role: "Project Manager" },
  { email: "contrib@example.invalid", name: "Casey Contributor", role: "Project Contributor" },
  { email: "readonly@example.invalid", name: "Robin Reader", role: "Read-Only User" },
];

export async function seedDev(db: Db) {
  const count = await db.query<{ n: number }>(`SELECT count(*) AS n FROM users`);
  if (Number(count.rows[0].n) > 0) return;
  for (const u of SEED_USERS) {
    await db.query(`INSERT INTO users (email, display_name, role_id) VALUES ($1, $2, (SELECT id FROM roles WHERE name = $3))`, [
      u.email, u.name, u.role,
    ]);
  }
  const id = (email: string) => db.query<{ id: number }>(`SELECT id FROM users WHERE email = $1`, [email]).then((r) => r.rows[0].id);
  const pm = await id("pm@example.invalid");
  const contrib = await id("contrib@example.invalid");
  const p1 = await db.query<{ id: number }>(
    `INSERT INTO projects (name, customer, manager_id, status, health, progress, created_by) VALUES ('Sample Network Implementation','Sample Agency A',$1,'Execution','Green',42,$1) RETURNING id`,
    [pm],
  );
  const p2 = await db.query<{ id: number }>(
    `INSERT INTO projects (name, customer, manager_id, status, health, progress, created_by) VALUES ('Sample Site Migration','Sample Agency B',$1,'Planning','Yellow',15,$1) RETURNING id`,
    [pm],
  );
  await db.query(`INSERT INTO project_memberships VALUES ($1,$2,'Manager')`, [p1.rows[0].id, pm]);
  await db.query(`INSERT INTO project_memberships VALUES ($1,$2,'Contributor')`, [p1.rows[0].id, contrib]);
  await db.query(`INSERT INTO project_memberships VALUES ($1,$2,'Manager')`, [p2.rows[0].id, pm]);
}
