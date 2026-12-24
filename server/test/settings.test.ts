import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { isDiscordWebhookUrl, sendDiscord } from "../src/discord.js";
import { clearDatabase, createTestApp, migrate, pool, WEBHOOK } from "./helpers.js";

beforeAll(migrate);
beforeEach(clearDatabase);
afterEach(() => vi.unstubAllGlobals());
afterAll(() => pool.end());

test("accepts only real Discord webhook addresses", () => {
  expect(isDiscordWebhookUrl(WEBHOOK)).toBe(true);
  expect(isDiscordWebhookUrl("https://discordapp.com/api/webhooks/1/a")).toBe(true);
  for (const url of [
    "http://discord.com/api/webhooks/1/a",
    "https://discord.com.evil.example/api/webhooks/1/a",
    "https://evil.example/discord.com/api/webhooks/1/a",
    "https://discord.com@evil.example/api/webhooks/1/a",
    "https://user:pass@discord.com/api/webhooks/1/a",
    "https://discord.com:8443/api/webhooks/1/a",
    "https://discord.com/api/webhooks/../users/1",
    "https://discord.com/login",
    "nonsense",
  ]) expect(isDiscordWebhookUrl(url), url).toBe(false);
});

test("sends without mentions and without following redirects", async () => {
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetchMock);
  await sendDiscord(WEBHOOK, { title: "@everyone", description: "x" });
  const init = fetchMock.mock.calls[0]![1];
  expect(init.redirect).toBe("error");
  expect(JSON.parse(String(init.body)).allowed_mentions).toEqual({ parse: [] });

  fetchMock.mockResolvedValueOnce(new Response("no", { status: 404 }));
  await expect(sendDiscord(WEBHOOK, { title: "x", description: "x" })).rejects.toThrow("404");
});

test("saves the webhook and sends a test alert", async () => {
  const { registerUser, sendDiscord: send } = await createTestApp();
  const ada = await registerUser("ada@example.com");
  expect((await ada("GET", "/api/settings")).json()).toEqual({ settings: { discordWebhookUrl: null } });
  expect((await ada("POST", "/api/settings/test-alert")).statusCode).toBe(400);
  expect((await ada("PUT", "/api/settings", { discordWebhookUrl: "https://evil.example/" })).statusCode).toBe(400);

  expect((await ada("PUT", "/api/settings", { discordWebhookUrl: WEBHOOK })).statusCode).toBe(200);
  expect((await ada("GET", "/api/settings")).json()).toEqual({ settings: { discordWebhookUrl: WEBHOOK } });
  expect((await ada("POST", "/api/settings/test-alert")).statusCode).toBe(204);
  send.mockRejectedValueOnce(new Error("down"));
  expect((await ada("POST", "/api/settings/test-alert")).statusCode).toBe(502);

  expect((await ada("PUT", "/api/settings", { discordWebhookUrl: null })).statusCode).toBe(200);
});
