import type pg from "pg";
import { checkProduct, type CheckerDeps } from "./checker.js";
import { deleteExpiredSessions } from "./sessions.js";

const TICK_MS = 60_000;
const CONCURRENCY = 3;

/**
 * Takes up to `limit` due products. SKIP LOCKED lets several servers claim at once without
 * getting the same rows. Moving next_check_at 10 minutes ahead keeps the claim after the
 * query ends; if this server crashes, the product simply becomes due again.
 */
export async function claimDueProducts(pool: pg.Pool, limit: number): Promise<{ id: string; url: string }[]> {
  const { rows } = await pool.query<{ id: string; url: string }>(
    `WITH due AS (
       SELECT id FROM products
       WHERE active AND next_check_at <= now()
       ORDER BY next_check_at LIMIT $1
       FOR UPDATE SKIP LOCKED
     )
     UPDATE products p SET next_check_at = now() + interval '10 minutes'
     FROM due WHERE p.id = due.id
     RETURNING p.id, p.url`,
    [limit],
  );
  return rows;
}

export function createScheduler(deps: CheckerDeps) {
  let timer: NodeJS.Timeout | undefined;
  let currentRun: Promise<void> | null = null;
  let stopping = false;

  async function run(): Promise<void> {
    try {
      await deleteExpiredSessions(deps.pool);
      while (!stopping) {
        const products = await claimDueProducts(deps.pool, CONCURRENCY);
        if (products.length === 0) break;
        await Promise.all(products.map((product) =>
          checkProduct(deps, product).catch((error) => deps.logError(error, "Product check crashed")),
        ));
      }
    } catch (error) {
      deps.logError(error, "Scheduler run failed");
    }
  }

  /** Starts a run, or returns the one in progress so that runs never overlap. */
  function tick(): Promise<void> {
    currentRun ??= run().finally(() => { currentRun = null; });
    return currentRun;
  }

  return {
    tick,
    start() {
      timer = setInterval(() => void tick(), TICK_MS);
      void tick();
    },
    /** Stops claiming new products and waits for the checks in progress. */
    async stop() {
      stopping = true;
      clearInterval(timer);
      await currentRun;
    },
  };
}
