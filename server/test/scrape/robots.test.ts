import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { assertAllowedByRobots, isPathAllowed, parseRobots } from "../../src/scrape/robots.js";
import { startServer } from "./localServer.js";

beforeEach(() => vi.stubEnv("ALLOW_PRIVATE_HOSTS", "true"));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

test.each([
  ["Disallow: /cart", "/cart/1", false],
  ["Disallow: /cart", "/product", true],
  ["Disallow:", "/product", true],
  ["Disallow: /\nAllow: /p/", "/p/mug", true],
  ["Disallow: /p\nAllow: /p", "/p", true],
  ["Disallow: /*?sort=", "/list?sort=asc", false],
  ["Disallow: /*.pdf$", "/a.pdf", false],
  ["Disallow: /*.pdf$", "/a.pdf?x=1", true],
  ["Disallow: /a$", "/ab", true],
  ["Disallow: /a*a$", "/a", true],
  ["Disallow: /košík # comment", "/ko%C5%A1%C3%ADk", false],
])("%j on %s -> allowed: %s", (rules, path, expected) => {
  expect(isPathAllowed(parseRobots(`User-agent: *\n${rules}`), path)).toBe(expected);
});

test("a group for our bot replaces the general one", () => {
  const rules = parseRobots("User-agent: *\nDisallow: /\n\nUser-agent: OtherBot\nUser-agent: PriceTrackerBot\nDisallow: /cart");
  expect(isPathAllowed(rules, "/product")).toBe(true);
  expect(isPathAllowed(rules, "/cart")).toBe(false);
});

test("many wildcards do not cause slow matching", () => {
  const rules = parseRobots(`User-agent: *\nDisallow: /${"a*".repeat(500)}b$`);
  const startedAt = Date.now();
  expect(isPathAllowed(rules, `/${"a".repeat(5000)}`)).toBe(true);
  expect(Date.now() - startedAt).toBeLessThan(500);
});

test("robots.txt is cached for one hour", async () => {
  let requests = 0;
  const { url } = await startServer((_request, response) => {
    requests++;
    response.end("User-agent: *\nDisallow: /private");
  });
  await Promise.all([assertAllowedByRobots(new URL(`${url}/a`)), assertAllowedByRobots(new URL(`${url}/b`))]);
  await expect(assertAllowedByRobots(new URL(`${url}/private`))).rejects.toMatchObject({ code: "ROBOTS_DISALLOWED" });
  expect(requests).toBe(1);

  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 61 * 60 * 1000 });
  await assertAllowedByRobots(new URL(`${url}/a`));
  expect(requests).toBe(2);
});

test("404 allows everything, 5xx blocks but is retried next time", async () => {
  let status = 503;
  const { url } = await startServer((_request, response) => response.writeHead(status).end());
  await expect(assertAllowedByRobots(new URL(url))).rejects.toMatchObject({ code: "ROBOTS_DISALLOWED" });
  status = 404;
  await expect(assertAllowedByRobots(new URL(url))).resolves.toBeUndefined();
});

test("an unreachable robots.txt blocks", async () => {
  const { url } = await startServer((request) => request.socket.destroy());
  await expect(assertAllowedByRobots(new URL(url))).rejects.toMatchObject({ code: "ROBOTS_DISALLOWED" });
});
