import { createHash, randomBytes } from "node:crypto";
import type { User } from "@price-tracker/shared";
import type pg from "pg";

export const SESSION_DAYS = 30;

// Only the hash is stored, so a leaked database does not contain usable session tokens.
const hashToken = (token: string) => createHash("sha256").update(token).digest();

/** Creates a session and returns the token for the cookie. */
export async function createSession(pool: pg.Pool, userId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await pool.query(
    "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))",
    [hashToken(token), userId, SESSION_DAYS],
  );
  return token;
}

export async function findSessionUser(pool: pg.Pool, token: string): Promise<User | null> {
  const { rows } = await pool.query<User>(
    `SELECT u.id, u.email FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [hashToken(token)],
  );
  return rows[0] ?? null;
}

export async function deleteSession(pool: pg.Pool, token: string): Promise<void> {
  await pool.query("DELETE FROM sessions WHERE token_hash = $1", [hashToken(token)]);
}

export async function deleteExpiredSessions(pool: pg.Pool): Promise<void> {
  await pool.query("DELETE FROM sessions WHERE expires_at <= now()");
}
