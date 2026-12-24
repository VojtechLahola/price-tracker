import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { clearDatabase, createTestApp, makeDue, migrate, pool, SHOP_URL, WEBHOOK } from "./helpers.js";

beforeAll(migrate);
beforeEach(clearDatabase);
afterAll(() => pool.end());

/** An app with one user who tracks one product (price 100.00 CZK) and has a webhook. */
async function setup(targetPrice: number | null = null) {
  const testApp = await createTestApp();
  const ada = await testApp.registerUser("ada@example.com");
  await ada("PUT", "/api/settings", { discordWebhookUrl: WEBHOOK });
  const created = await ada("POST", "/api/products", { url: SHOP_URL, targetPrice });
  expect(created.statusCode).toBe(201);
  const product = created.json().product;
  const path = `/api/products/${product.id}`;

  /** Changes the price in the fake shop and checks the product. */
  async function checkAt(price: number) {
    testApp.page.price = price;
    await makeDue();
    const response = await ada("POST", `${path}/check`);
    expect(response.statusCode).toBe(200);
    return response.json().product;
  }
  return { ...testApp, ada, product, path, checkAt };
}

test("adds a product with its first price point", async () => {
  const { ada, product, path } = await setup(90_00);
  expect(product).toMatchObject({
    url: SHOP_URL, name: "Lamp", shop: "shop.example", currency: "CZK", currentPrice: 100_00,
    previousPrice: null, lowestPrice: 100_00, highestPrice: 100_00, targetPrice: 90_00,
    inStock: true, active: true, lastError: null,
  });
  const detail = (await ada("GET", path)).json();
  expect(detail.product).toEqual(product);
  expect(detail.history).toEqual([{ price: 100_00, checkedAt: expect.any(String) }]);
  expect((await ada("GET", "/api/products")).json()).toEqual({ products: [product] });
});

test("rejects duplicates, bad input and pages without a price", async () => {
  const { ada, scrapeProduct } = await setup();
  const add = (payload: object) => ada("POST", "/api/products", payload);
  expect((await add({ url: `${SHOP_URL}#reviews` })).statusCode).toBe(409);
  expect((await add({ url: "ftp://shop.example/x" })).statusCode).toBe(400);
  expect((await add({ url: "https://shop.example/x", targetPrice: 1.5 })).statusCode).toBe(400);

  scrapeProduct.mockRejectedValueOnce(Object.assign(new Error("x"), { code: "PRICE_NOT_FOUND" }));
  const unreadable = await add({ url: "https://shop.example/x" });
  expect(unreadable.statusCode).toBe(422);
  expect(unreadable.json()).toEqual({ error: "No price was found on this page." });
});

test("two simultaneous adds of one URL create one product", async () => {
  const { registerUser } = await createTestApp();
  const ada = await registerUser("ada@example.com");
  const responses = await Promise.all([1, 2].map(() => ada("POST", "/api/products", { url: SHOP_URL })));
  expect(responses.map((response) => response.statusCode).sort()).toEqual([201, 409]);
});

test("users cannot see or change each other's products", async () => {
  const { registerUser, path, ada } = await setup();
  const bob = await registerUser("bob@example.com");
  expect((await bob("GET", "/api/products")).json()).toEqual({ products: [] });
  await makeDue();
  expect((await bob("GET", path)).statusCode).toBe(404);
  expect((await bob("PATCH", path, { name: "Mine" })).statusCode).toBe(404);
  expect((await bob("POST", `${path}/check`)).statusCode).toBe(404);
  expect((await bob("DELETE", path)).statusCode).toBe(404);
  expect((await ada("GET", path)).json().product.name).toBe("Lamp");
  // The same URL can be tracked by both.
  expect((await bob("POST", "/api/products", { url: SHOP_URL })).statusCode).toBe(201);
});

test("PATCH changes only the fields that were sent; DELETE removes", async () => {
  const { ada, path } = await setup(90_00);
  expect((await ada("PATCH", path, { name: "Desk lamp" })).json().product)
    .toMatchObject({ name: "Desk lamp", targetPrice: 90_00, active: true });
  expect((await ada("PATCH", path, { targetPrice: null, active: false })).json().product)
    .toMatchObject({ name: "Desk lamp", targetPrice: null, active: false });
  expect((await ada("PATCH", path, { name: " " })).statusCode).toBe(400);
  expect((await ada("DELETE", path)).statusCode).toBe(204);
  expect((await ada("GET", path)).statusCode).toBe(404);
  expect((await ada("GET", "/api/products/not-a-uuid")).statusCode).toBe(404);
});

test("a check records the price and is limited to one per minute", async () => {
  const { ada, path, checkAt } = await setup();
  await checkAt(120_00);
  const product = await checkAt(120_00);
  expect(product).toMatchObject({
    currentPrice: 120_00, previousPrice: 100_00, lowestPrice: 100_00, highestPrice: 120_00,
  });
  const { history } = (await ada("GET", path)).json();
  expect(history.map((point: { price: number }) => point.price)).toEqual([100_00, 120_00, 120_00]);
  expect((await ada("POST", `${path}/check`)).statusCode).toBe(429);
});

test("a failed check keeps the old price and backs off", async () => {
  const { page, checkAt, scrapeProduct } = await setup();
  const minutesToNextCheck = async () => {
    const { rows } = await pool.query("SELECT extract(epoch FROM next_check_at - now()) / 60 AS minutes FROM products");
    return Number(rows[0].minutes);
  };
  scrapeProduct.mockRejectedValueOnce(Object.assign(new Error("x"), { code: "FETCH_FAILED" }));
  expect(await checkAt(1)).toMatchObject({ currentPrice: 100_00, lastError: "The shop's page could not be loaded." });
  expect(await minutesToNextCheck()).toBeCloseTo(360, 0);

  page.currency = "EUR";
  expect(await checkAt(1)).toMatchObject({
    currentPrice: 100_00, currency: "CZK", lowestPrice: 100_00, lastError: "The page now shows EUR instead of CZK.",
  });
  expect(await minutesToNextCheck()).toBeCloseTo(720, 0);

  page.currency = "CZK";
  expect(await checkAt(95_00)).toMatchObject({ currentPrice: 95_00, lastError: null });
  expect(await minutesToNextCheck()).toBeCloseTo(360, 0);
});

test("with a target, alerts only when the price crosses it", async () => {
  const { checkAt, sendDiscord } = await setup(90_00);
  await checkAt(95_00);
  expect(sendDiscord).toHaveBeenCalledTimes(0);
  await checkAt(90_00);
  expect(sendDiscord).toHaveBeenCalledTimes(1);
  expect(sendDiscord).toHaveBeenCalledWith(WEBHOOK, {
    title: "Lamp", url: SHOP_URL,
    description: expect.stringMatching(/90\.00 at shop\.example, down from .*95\.00\. Your target was .*90\.00\./),
  });
  await checkAt(80_00); // still below: no second alert
  expect(sendDiscord).toHaveBeenCalledTimes(1);
  await checkAt(100_00);
  await checkAt(85_00); // crossed again
  expect(sendDiscord).toHaveBeenCalledTimes(2);
});

test("without a target, alerts on every drop, and a broken webhook does not fail the check", async () => {
  const { checkAt, sendDiscord } = await setup();
  await checkAt(110_00);
  expect(sendDiscord).toHaveBeenCalledTimes(0);
  sendDiscord.mockRejectedValueOnce(new Error("Discord is down"));
  expect(await checkAt(105_00)).toMatchObject({ currentPrice: 105_00, lastError: null });
  await checkAt(104_00);
  expect(sendDiscord).toHaveBeenCalledTimes(2);
});
