import type { Db } from "./db.js";
import type { RoleName } from "./db.js";

export interface User {
  id: number;
  email: string;
  displayName: string;
  role: RoleName;
}

interface UserRow {
  id: number;
  email: string;
  display_name: string;
  role: RoleName;
  active: boolean;
}

const toUser = (r: UserRow): User => ({ id: r.id, email: r.email, displayName: r.display_name, role: r.role });
const SELECT = `SELECT u.id, u.email, u.display_name, r.name AS role, u.active FROM users u JOIN roles r ON r.id = u.role_id`;

export async function findUserByEmail(db: Db, email: string): Promise<User | null> {
  const { rows } = await db.query<UserRow>(`${SELECT} WHERE lower(u.email) = lower($1) AND u.active = TRUE`, [email]);
  return rows[0] ? toUser(rows[0]) : null;
}

export async function listUsers(db: Db): Promise<User[]> {
  const { rows } = await db.query<UserRow>(`${SELECT} WHERE u.active = TRUE ORDER BY u.display_name`);
  return rows.map(toUser);
}

// First Entra sign-in provisions the least-privileged role; admins promote users explicitly.
export async function provisionEntraUser(db: Db, oid: string, email: string, displayName: string): Promise<User | null> {
  const byOid = await db.query<UserRow>(`${SELECT} WHERE u.entra_oid = $1 AND u.active = TRUE`, [oid]);
  if (byOid.rows[0]) return toUser(byOid.rows[0]);
  const existing = await db.query<{ id: number }>(`SELECT id FROM users WHERE lower(email) = lower($1)`, [email]);
  if (existing.rows[0]) {
    await db.query(`UPDATE users SET entra_oid = $1, updated_at = now() WHERE id = $2`, [oid, existing.rows[0].id]);
  } else {
    await db.query(
      `INSERT INTO users (entra_oid, email, display_name, role_id) VALUES ($1, $2, $3, (SELECT id FROM roles WHERE name = 'Read-Only User'))`,
      [oid, email, displayName],
    );
  }
  return findUserByEmail(db, email);
}
