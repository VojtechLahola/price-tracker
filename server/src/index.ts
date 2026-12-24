import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { sendDiscord } from "./discord.js";
import { runMigrations } from "./migrate.js";
import { createScheduler } from "./scheduler.js";
import { scrapeProduct } from "./scrape/index.js";

const config = loadConfig(process.env);
const pool = new pg.Pool({ connectionString: config.databaseUrl });

// In development Vite serves the frontend, so the build usually does not exist.
const webDist = fileURLToPath(new URL("../../web/dist", import.meta.url));

const app = await buildApp({
  pool,
  scrapeProduct,
  sendDiscord,
  checkIntervalMinutes: config.checkIntervalMinutes,
  cookieSecure: config.cookieSecure,
  trustProxy: config.trustProxy,
  webDist: existsSync(webDist) ? webDist : undefined,
  logger: true,
});
const logError = (error: unknown, message: string) => app.log.error(error, message);
// Without a listener, a dropped idle connection would crash the process.
pool.on("error", (error) => logError(error, "Idle database connection failed"));

const scheduler = createScheduler({
  pool, scrapeProduct, sendDiscord, logError, checkIntervalMinutes: config.checkIntervalMinutes,
});

let shuttingDown = false;
async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  // Docker kills the container after 10 s, so do not wait for a stuck request longer than that.
  setTimeout(() => process.exit(1), 9_000).unref();
  await Promise.all([app.close(), scheduler.stop()]);
  await pool.end();
}
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

await runMigrations(pool);
await app.listen({ host: config.host, port: config.port });
scheduler.start();
