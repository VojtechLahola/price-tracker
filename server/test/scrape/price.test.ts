import { expect, test } from "vitest";
import { parsePrice } from "../../src/scrape/price.js";

test.each([
  ["1 299,00", 129900],
  ["1.299,00", 129900],
  ["1,299.00", 129900],
  ["1299", 129900],
  ["1299.0000", 129900],
  ["1\u00a0299\u00a0Kč", 129900],
  ["1\u202f299,50 Kč", 129950],
  ["1 299,-", 129900],
  ["od 12 990 Kč", 1299000],
  ["1.234.567,89", 123456789],
  ["1.299", 129900],
  ["0.500", 50],
  ["€19.9", 1990],
  [19.99, 1999],
  [1.299, 130],
  [1299.9900000000002, 129999],
  [1.005, 101],
])("parses %j as %i minor units", (input, expected) => {
  expect(parsePrice(input)).toBe(expected);
});

test.each([0, "0,00", -5, "-5", "− 100 Kč", "", "Zdarma", NaN, Infinity, 1e21, "999999999999", null, undefined, {}])(
  "rejects %j", (input) => {
    expect(parsePrice(input)).toBeNull();
  },
);
