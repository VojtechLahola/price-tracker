import { readdir, readFile } from "node:fs/promises";
import type pg from "pg";

// Resolves to server/migrations from both src/ (tsx) and dist/ (compiled).
const MIGRATIONS_DIR = new URL("../migrations/", import.meta.url);
const LOCK_ID = 727_001; // arbitrary, only has to be the same in every instance

/** Applies every migrations/*.sql file that has not run yet, in file name order. */
export async function runMigrations(pool: pg.Pool): Promise<void> {
  const client = await pool.connect();
  try {
    // Two servers starting together must not run the same migration twice.
    await client.query("SELECT pg_advisory_lock($1)", [LOCK_ID]);
    await client.query(
      "CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
    );
    const { rows } = await client.query<{ name: string }>("SELECT name FROM schema_migrations");
    const applied = new Set(rows.map((row) => row.name));
    const files = (await readdir(MIGRATIONS_DIR)).filter((name) => name.endsWith(".sql")).sort();

    for (const name of files) {
      if (applied.has(name)) continue;
      await client.query("BEGIN");
      await client.query(await readFile(new URL(name, MIGRATIONS_DIR), "utf8"));
      await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [name]);
      await client.query("COMMIT");
    }
  } finally {
    // Closing the connection (true) releases the lock and undoes a half-finished migration.
    client.release(true);
  }
}
