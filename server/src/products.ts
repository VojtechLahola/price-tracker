import type { PricePoint, Product } from "@price-tracker/shared";
import type pg from "pg";
import { withTransaction } from "./db.js";
import type { ScrapedProduct } from "./scrape.types.js";

interface ProductRow {
  id: string; url: string; name: string; shop: string; image_url: string | null; currency: string;
  // pg returns bigint columns as strings
  current_price: string; previous_price: string | null; target_price: string | null;
  lowest_price: string; highest_price: string;
  in_stock: boolean | null; active: boolean;
  last_checked_at: Date; last_error: string | null; created_at: Date;
}

const SELECT_PRODUCT = `
  SELECT p.*, history.lowest_price, history.highest_price
  FROM products p
  CROSS JOIN LATERAL (
    SELECT min(price) AS lowest_price, max(price) AS highest_price
    FROM price_points WHERE product_id = p.id
  ) history`;

const toNumber = (value: string | null) => (value === null ? null : Number(value));

function toProduct(row: ProductRow): Product {
  return {
    id: row.id, url: row.url, name: row.name, shop: row.shop, imageUrl: row.image_url,
    currency: row.currency,
    currentPrice: Number(row.current_price),
    previousPrice: toNumber(row.previous_price),
    lowestPrice: Number(row.lowest_price),
    highestPrice: Number(row.highest_price),
    targetPrice: toNumber(row.target_price),
    inStock: row.in_stock, active: row.active,
    lastCheckedAt: row.last_checked_at.toISOString(),
    lastError: row.last_error,
    createdAt: row.created_at.toISOString(),
  };
}

// Every function below takes userId, so a user can never reach someone else's product.

export async function listProducts(pool: pg.Pool, userId: string): Promise<Product[]> {
  const { rows } = await pool.query<ProductRow>(
    `${SELECT_PRODUCT} WHERE p.user_id = $1 ORDER BY p.created_at DESC, p.id`,
    [userId],
  );
  return rows.map(toProduct);
}

export async function getProduct(pool: pg.Pool, userId: string, id: string): Promise<Product | null> {
  const { rows } = await pool.query<ProductRow>(
    `${SELECT_PRODUCT} WHERE p.id = $1 AND p.user_id = $2`,
    [id, userId],
  );
  return rows[0] ? toProduct(rows[0]) : null;
}

export async function getHistory(pool: pg.Pool, userId: string, id: string): Promise<PricePoint[]> {
  const { rows } = await pool.query<{ price: string; checked_at: Date }>(
    `SELECT h.price, h.checked_at FROM price_points h JOIN products p ON p.id = h.product_id
     WHERE p.id = $1 AND p.user_id = $2 ORDER BY h.checked_at, h.id`,
    [id, userId],
  );
  return rows.map((row) => ({ price: Number(row.price), checkedAt: row.checked_at.toISOString() }));
}

export async function isTracked(pool: pg.Pool, userId: string, url: string): Promise<boolean> {
  const { rowCount } = await pool.query("SELECT 1 FROM products WHERE user_id = $1 AND url = $2", [userId, url]);
  return rowCount !== 0;
}

/** Saves the product with its first price point. Returns null if the user already tracks this URL. */
export async function insertProduct(
  pool: pg.Pool,
  userId: string,
  input: { url: string; shop: string; targetPrice: number | null; scraped: ScrapedProduct; checkIntervalMinutes: number },
): Promise<Product | null> {
  const { scraped } = input;
  const id = await withTransaction(pool, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO products (user_id, url, name, shop, image_url, currency, current_price, target_price, in_stock, next_check_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now() + make_interval(mins => $10))
       ON CONFLICT (user_id, url) DO NOTHING RETURNING id`,
      [userId, input.url, scraped.name, input.shop, scraped.imageUrl, scraped.currency, scraped.price,
        input.targetPrice, scraped.inStock, input.checkIntervalMinutes],
    );
    const newId = rows[0]?.id;
    if (newId) {
      await client.query("INSERT INTO price_points (product_id, price) VALUES ($1, $2)", [newId, scraped.price]);
    }
    return newId;
  });
  return id ? getProduct(pool, userId, id) : null;
}

export async function updateProduct(
  pool: pg.Pool,
  userId: string,
  id: string,
  changes: { name?: string; targetPrice?: number | null; active?: boolean },
): Promise<Product | null> {
  // targetPrice needs its own "was it sent?" flag because null means "remove the target".
  await pool.query(
    `UPDATE products SET
       name = COALESCE($3, name),
       active = COALESCE($4, active),
       target_price = CASE WHEN $5::boolean THEN $6::bigint ELSE target_price END
     WHERE id = $1 AND user_id = $2`,
    [id, userId, changes.name ?? null, changes.active ?? null,
      changes.targetPrice !== undefined, changes.targetPrice ?? null],
  );
  return getProduct(pool, userId, id);
}

export async function deleteProduct(pool: pg.Pool, userId: string, id: string): Promise<boolean> {
  const { rowCount } = await pool.query("DELETE FROM products WHERE id = $1 AND user_id = $2", [id, userId]);
  return rowCount !== 0;
}

/**
 * Reserves a manual check. The condition is inside the UPDATE, so two clicks
 * at the same moment cannot both pass the 60 second limit.
 */
export async function reserveManualCheck(pool: pg.Pool, userId: string, id: string): Promise<boolean> {
  const { rowCount } = await pool.query(
    `UPDATE products SET last_checked_at = now()
     WHERE id = $1 AND user_id = $2 AND last_checked_at <= now() - interval '60 seconds'`,
    [id, userId],
  );
  return rowCount !== 0;
}
