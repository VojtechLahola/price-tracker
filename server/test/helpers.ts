import pg from "pg";
import { expect, vi } from "vitest";
import { buildApp, type AppOptions } from "../src/app.js";
import type { SendDiscord } from "../src/discord.js";
import { runMigrations } from "../src/migrate.js";
import type { ScrapeProduct } from "../src/scrape.types.js";

const databaseUrl =
  process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/price_tracker_test";
// The tests empty all tables, so refuse to touch a database that is not meant for them.
if (!new URL(databaseUrl).pathname.endsWith("_test")) throw new Error("The test database name must end with _test");

export const pool = new pg.Pool({ connectionString: databaseUrl });
export const migrate = () => runMigrations(pool);
export const clearDatabase = () => pool.query("TRUNCATE users CASCADE");

export const WEBHOOK = "https://discord.com/api/webhooks/123/abc-DEF_1";
export const SHOP_URL = "https://www.shop.example/lamp";

export async function createTestApp(options: Partial<AppOptions> = {}) {
  const page = { name: "Lamp", price: 100_00, currency: "CZK", imageUrl: null, inStock: true };
  const scrapeProduct = vi.fn<ScrapeProduct>(async () => ({ ...page }));
  const sendDiscord = vi.fn<SendDiscord>(async () => {});
  const app = await buildApp({ pool, scrapeProduct, sendDiscord, authRateLimit: 1000, ...options });

  /** Registers a user and returns a function that sends requests as that user. */
  async function registerUser(email: string) {
    const response = await app.inject({
      method: "POST", url: "/api/auth/register", payload: { email, password: "correct horse" },
    });
    expect(response.statusCode).toBe(201);
    const sid = response.cookies.find((cookie) => cookie.name === "sid")!.value;
    return (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: object) =>
      app.inject({ method, url, payload, cookies: { sid } });
  }

  /** `page` is what the fake shop shows; change it to simulate a new price. */
  return { app, page, scrapeProduct, sendDiscord, registerUser };
}

/** Pretends the last check was long ago, so a product may be checked again. */
export const makeDue = () =>
  pool.query("UPDATE products SET last_checked_at = now() - interval '1 day', next_check_at = now() - interval '1 day'");
