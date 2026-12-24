import type pg from "pg";
import { priceDropMessage, shouldAlert } from "./alerts.js";
import { withTransaction } from "./db.js";
import type { SendDiscord } from "./discord.js";
import { scrapeErrorMessage } from "./errors.js";
import type { ScrapeProduct, ScrapedProduct } from "./scrape.types.js";

export interface CheckerDeps {
  pool: pg.Pool;
  scrapeProduct: ScrapeProduct;
  sendDiscord: SendDiscord;
  checkIntervalMinutes: number;
  logError: (error: unknown, message: string) => void;
}

interface LockedProduct {
  name: string; shop: string; url: string; currency: string;
  current_price: string; target_price: string | null;
}

const MAX_BACKOFF_MINUTES = 7 * 24 * 60;

/** Scrapes one product and stores the result. A failed scrape is saved to last_error, not thrown. */
export async function checkProduct(deps: CheckerDeps, product: { id: string; url: string }): Promise<void> {
  let scraped: ScrapedProduct;
  try {
    scraped = await deps.scrapeProduct(product.url);
  } catch (error) {
    const message = scrapeErrorMessage(error);
    if (!message) deps.logError(error, "Unexpected error while scraping");
    await saveFailure(deps, product.id, message ?? "The check failed unexpectedly.");
    return;
  }
  await savePrice(deps, product.id, scraped);
}

async function savePrice(deps: CheckerDeps, id: string, scraped: ScrapedProduct): Promise<void> {
  const before = await withTransaction(deps.pool, async (client) => {
    // The lock makes parallel checks of one product take turns, so a drop is alerted only once.
    const { rows } = await client.query<LockedProduct>(
      "SELECT name, shop, url, currency, current_price, target_price FROM products WHERE id = $1 FOR UPDATE",
      [id],
    );
    const row = rows[0];
    if (!row || row.currency !== scraped.currency) return row;

    await client.query(
      `UPDATE products SET
         previous_price = CASE WHEN current_price <> $2 THEN current_price ELSE previous_price END,
         current_price = $2, image_url = $3, in_stock = $4,
         last_checked_at = now(), next_check_at = now() + make_interval(mins => $5),
         last_error = NULL, failure_count = 0
       WHERE id = $1`,
      [id, scraped.price, scraped.imageUrl, scraped.inStock, deps.checkIntervalMinutes],
    );
    await client.query("INSERT INTO price_points (product_id, price) VALUES ($1, $2)", [id, scraped.price]);
    return row;
  });

  if (!before) return; // deleted while we were scraping
  if (before.currency !== scraped.currency) {
    await saveFailure(deps, id, `The page now shows ${scraped.currency} instead of ${before.currency}.`);
    return;
  }

  const oldPrice = Number(before.current_price);
  const targetPrice = before.target_price === null ? null : Number(before.target_price);
  if (!shouldAlert(oldPrice, scraped.price, targetPrice)) return;
  try {
    await sendAlert(deps, id, { ...before, oldPrice, newPrice: scraped.price, targetPrice });
  } catch (error) {
    // The price is already saved; a broken webhook must not turn the check into a failure.
    deps.logError(error, "Price alert could not be sent");
  }
}

async function sendAlert(deps: CheckerDeps, id: string, drop: Parameters<typeof priceDropMessage>[0]) {
  const { rows } = await deps.pool.query<{ discord_webhook_url: string | null }>(
    "SELECT u.discord_webhook_url FROM users u JOIN products p ON p.user_id = u.id WHERE p.id = $1",
    [id],
  );
  const webhookUrl = rows[0]?.discord_webhook_url;
  if (webhookUrl) await deps.sendDiscord(webhookUrl, priceDropMessage(drop));
}

/** Each failure in a row doubles the wait before the next automatic check, up to a week. */
async function saveFailure(deps: CheckerDeps, id: string, message: string): Promise<void> {
  await deps.pool.query(
    `UPDATE products SET
       last_error = $2, last_checked_at = now(), failure_count = failure_count + 1,
       next_check_at = now() + make_interval(mins => LEAST($3 * power(2, LEAST(failure_count, 20)), $4)::int)
     WHERE id = $1`,
    [id, message, deps.checkIntervalMinutes, MAX_BACKOFF_MINUTES],
  );
}
