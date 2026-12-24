import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ScrapeError, scrapeProduct } from "../../src/scrape/index.js";
import { startServer } from "./localServer.js";

const PRODUCT = `<script type="application/ld+json">
  {"@type":"Product","name":"Mug","image":"/mug.png","offers":{"price":"299","priceCurrency":"CZK"}}</script>`;

beforeEach(() => vi.stubEnv("ALLOW_PRIVATE_HOSTS", "true"));
afterEach(() => vi.unstubAllEnvs());

/** A shop with the given robots.txt that serves `body` everywhere else. */
function startShop(robots: string, body: string, visited: { path: string; at: number }[] = []) {
  return startServer((request, response) => {
    visited.push({ path: request.url!, at: Date.now() });
    if (request.url === "/robots.txt") response.end(robots);
    else if (request.url === "/gone") response.writeHead(404).end();
    else response.writeHead(200, { "content-type": "text/html" }).end(body);
  });
}

test("scrapes a product and keeps 2 s between requests to one host", async () => {
  const visited: { path: string; at: number }[] = [];
  const { url } = await startShop("", PRODUCT, visited);

  const product = await scrapeProduct(`${url}/mug`);

  expect(product).toEqual({ name: "Mug", price: 29900, currency: "CZK", imageUrl: `${url}/mug.png`, inStock: null });
  expect(visited.map(({ path }) => path)).toEqual(["/robots.txt", "/mug"]);
  expect(visited[1]!.at - visited[0]!.at).toBeGreaterThanOrEqual(1950); // small timer tolerance
});

test("obeys robots.txt of the host it is redirected to", async () => {
  const visited: { path: string; at: number }[] = [];
  const target = await startShop("User-agent: *\nDisallow: /", PRODUCT, visited);
  const { url } = await startServer((request, response) => {
    if (request.url === "/robots.txt") response.writeHead(404).end();
    else response.writeHead(302, { location: `${target.url}/mug` }).end();
  });
  await expect(scrapeProduct(url)).rejects.toMatchObject({ code: "ROBOTS_DISALLOWED" });
  expect(visited.map(({ path }) => path)).toEqual(["/robots.txt"]);
});

test("reports missing pages and pages without a price", async () => {
  const { url } = await startShop("", "<h1>About us</h1>");
  await expect(scrapeProduct(`${url}/gone`)).rejects.toMatchObject({ code: "FETCH_FAILED" });
  const error = await scrapeProduct(`${url}/about`).catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(ScrapeError);
  expect(error).toMatchObject({ code: "PRICE_NOT_FOUND" });
}, 10_000);
