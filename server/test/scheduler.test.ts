import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { claimDueProducts, createScheduler } from "../src/scheduler.js";
import { clearDatabase, createTestApp, makeDue, migrate, pool } from "./helpers.js";

beforeAll(migrate);
beforeEach(clearDatabase);
afterAll(() => pool.end());

/** An app with one user who tracks `count` products that are all due. */
async function setup(count: number) {
  const testApp = await createTestApp();
  const ada = await testApp.registerUser("ada@example.com");
  const paths: string[] = [];
  for (let i = 0; i < count; i++) {
    const response = await ada("POST", "/api/products", { url: `https://shop.example/${i}` });
    paths.push(`/api/products/${response.json().product.id}`);
  }
  await makeDue();
  testApp.scrapeProduct.mockClear();
  const scheduler = createScheduler({
    pool, scrapeProduct: testApp.scrapeProduct, sendDiscord: testApp.sendDiscord,
    checkIntervalMinutes: 360, logError: vi.fn(),
  });
  return { ...testApp, ada, paths, scheduler };
}

test("a product is claimed only once, even by two servers at the same time", async () => {
  await setup(5);
  const claims = (await Promise.all([claimDueProducts(pool, 3), claimDueProducts(pool, 3)])).flat();
  claims.push(...(await claimDueProducts(pool, 3)));
  expect(claims).toHaveLength(5);
  expect(new Set(claims.map((product) => product.id)).size).toBe(5);
});

test("rows locked by another server are skipped", async () => {
  await setup(2);
  const other = await pool.connect();
  try {
    await other.query("BEGIN");
    const locked = await other.query("SELECT id FROM products LIMIT 1 FOR UPDATE");
    const claimed = await claimDueProducts(pool, 10);
    expect(claimed).toHaveLength(1);
    expect(claimed[0]!.id).not.toBe(locked.rows[0].id);
  } finally {
    await other.query("ROLLBACK");
    other.release();
  }
});

test("a tick checks all due products except paused ones", async () => {
  const { ada, paths, page, scheduler, scrapeProduct } = await setup(5);
  await ada("PATCH", paths[0]!, { active: false });
  page.price = 70_00;
  await scheduler.tick();
  expect(scrapeProduct).toHaveBeenCalledTimes(4);
  expect((await ada("GET", paths[1]!)).json().product.currentPrice).toBe(70_00);
  await scheduler.tick(); // nothing is due any more
  expect(scrapeProduct).toHaveBeenCalledTimes(4);
});

test("ticks do not overlap and stop() waits for the running check", async () => {
  const { page, scheduler, scrapeProduct } = await setup(1);
  let finishScrape = () => {};
  scrapeProduct.mockImplementationOnce(() => new Promise((resolve) => {
    finishScrape = () => resolve({ ...page });
  }));
  const first = scheduler.tick();
  expect(scheduler.tick()).toBe(first);
  await vi.waitFor(() => expect(scrapeProduct).toHaveBeenCalledTimes(1));

  let stopped = false;
  const stop = scheduler.stop().then(() => { stopped = true; });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(stopped).toBe(false);
  finishScrape();
  await stop;
  expect((await pool.query("SELECT 1 FROM price_points")).rowCount).toBe(2);
});
