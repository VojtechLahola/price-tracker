import { describe, expect, it } from "vitest";
import { indexAt, layout, niceTicks } from "./chart";
import { safeUrl } from "./format";
import { deal, formatMoney, parseMoney, toInput } from "./money";

const plain = (s: string) => s.replace(/\s/g, " ");

describe("money", () => {
  it.each([
    ["1299,50", 129950], ["1299.50", 129950], ["1299", 129900], ["1299,5", 129950],
    ["1 299,50", 129950], ["1.299,50", 129950], ["1,299.50", 129950], ["19.99", 1999],
  ])("reads %s", (text, minor) => expect(parseMoney(text)).toBe(minor));

  it.each(["", "abc", "-5", "0", "1,299", "12.345", "1,2,3", "1.299.50", "1e5"])("rejects %j", (text) =>
    expect(parseMoney(text)).toBeNull());

  it("respects currencies without decimals", () => {
    expect(parseMoney("1299", 0)).toBe(1299);
    expect(parseMoney("1299,50", 0)).toBeNull();
    expect(formatMoney(1299, "JPY", "en")).toBe("¥1,299");
  });

  it("formats minor units and survives a bad currency code", () => {
    expect(plain(formatMoney(129900, "CZK", "cs-CZ"))).toBe("1 299,00 Kč");
    expect(formatMoney(1999, "??", "en")).toBe("19.99");
    expect(toInput(129950)).toBe("1299.50");
  });

  it("marks a deal only when the price is worth acting on", () => {
    const p = { currentPrice: 100, lowestPrice: 100, highestPrice: 100, targetPrice: null };
    expect(deal(p)).toBeNull();
    expect(deal({ ...p, highestPrice: 200 })).toBe("Lowest price so far");
    expect(deal({ ...p, targetPrice: 100 })).toBe("Target reached");
  });
});

describe("chart", () => {
  const box = { left: 0, right: 100, top: 0, bottom: 100 };
  const history = [
    { price: 100, checkedAt: "2026-01-01T00:00:00Z" },
    { price: 200, checkedAt: "2026-01-02T00:00:00Z" },
  ];

  it("picks round ticks that enclose the data", () => {
    expect(niceTicks(99900, 149000)).toEqual([80000, 100000, 120000, 140000, 160000]);
    const flat = niceTicks(500, 500);
    expect(flat[0]).toBeLessThan(500);
    expect(flat.at(-1)).toBeGreaterThan(500);
  });

  it("draws steps and carries the last price to the latest check", () => {
    const chart = layout(history, null, Date.parse("2026-01-03T00:00:00Z"), box);
    expect(chart.path).toBe("M0,100H50V0H100");
    expect(indexAt(chart.dots, 49)).toBe(0);
    expect(indexAt(chart.dots, 51)).toBe(1);
  });

  it("keeps the target inside the plot and handles a single price", () => {
    const chart = layout(history.slice(0, 1), 20, 0, box);
    expect(chart.y(20)).toBeLessThanOrEqual(100);
    expect(chart.path).not.toContain("NaN");
  });
});

it("only lets web addresses through", () => {
  expect(safeUrl("https://shop.cz/a")).toBe("https://shop.cz/a");
  expect(safeUrl("javascript:alert(1)")).toBeNull();
  expect(safeUrl("data:image/png;base64,AA")).toBeNull();
});
