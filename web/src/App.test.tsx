import type { Product } from "@price-tracker/shared";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "./App";

const kettle: Product = {
  id: "p1", url: "https://shop.example/kettle", name: "Steel kettle", shop: "shop.example", imageUrl: null,
  currency: "CZK", currentPrice: 129900, previousPrice: null, lowestPrice: 129900, highestPrice: 129900,
  targetPrice: 99950, inStock: true, active: true, lastCheckedAt: "2026-01-01T00:00:00Z", lastError: null, createdAt: "2026-01-01T00:00:00Z",
};

type Reply = [status: number, body?: unknown];
let routes: Record<string, Reply>;
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const [status, body] = routes[`${init?.method} ${url}`] ?? [404, { error: "Not found" }];
  return new Response(body === undefined ? null : JSON.stringify(body), { status });
});

beforeEach(() => {
  routes = { "GET /api/auth/me": [200, { user: { id: "u1", email: "a@b.cz" } }], "GET /api/products": [200, { products: [] }] };
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(cleanup);

const open = (path = "/") => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
const posts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === "POST");

it("adds a product with a comma target price", async () => {
  routes["POST /api/products"] = [201, { product: kettle }];
  open();
  await screen.findByText("Nothing on the shelf yet");
  await userEvent.type(screen.getByLabelText("Product link"), kettle.url);
  await userEvent.type(screen.getByLabelText("Target price (optional)"), "999,50");
  await userEvent.click(screen.getByRole("button", { name: "Track price" }));

  expect(await screen.findByRole("link", { name: "Steel kettle" })).toBeTruthy();
  expect(JSON.parse(String(posts()[0]![1]!.body))).toEqual({ url: kettle.url, targetPrice: 99950 });
  expect((screen.getByLabelText("Product link") as HTMLInputElement).value).toBe("");
});

it("explains bad input without calling the server, and keeps the link when the shop can't be read", async () => {
  routes["POST /api/products"] = [422, { error: "No price found on that page" }];
  open();
  const link = await screen.findByLabelText("Product link");
  await userEvent.type(link, "javascript:alert(1)");
  await userEvent.click(screen.getByRole("button", { name: "Track price" }));
  expect(screen.getByText(/starting with https/)).toBeTruthy();
  expect(posts()).toHaveLength(0);

  await userEvent.clear(link);
  await userEvent.type(link, kettle.url);
  await userEvent.click(screen.getByRole("button", { name: "Track price" }));
  expect((await screen.findByRole("alert")).textContent).toBe("No price found on that page");
  expect((link as HTMLInputElement).value).toBe(kettle.url);
});

it("sends an expired session to log in", async () => {
  routes["GET /api/products"] = [401, { error: "Not signed in" }];
  open();
  expect(await screen.findByRole("heading", { name: "Log in" })).toBeTruthy();
});
