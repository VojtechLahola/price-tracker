/** 20 million in major units. Also keeps values inside a 32-bit integer column. */
const MAX_MINOR_UNITS = 2_000_000_000;

// "1 299", "1.299,00", "1,299.00": groups of exactly three digits, then optional decimals.
const GROUPED = /^([1-9]\d{0,2}(?:[ .,'’]\d{3})+)(?:[.,](\d+))?(?!\d)/;
// "1299", "1299.9", "0,50"
const PLAIN = /^(\d+)(?:[.,](\d+))?/;

/**
 * Parses a price into integer minor units (haléře, cents), or null if it is not a usable price.
 * Works on digits as text, because 19.99 * 100 is not exactly 1999 in floating point.
 */
export function parsePrice(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;

  // A number's dot is always a decimal point, so 1.299 must not be read as 1 299.
  const isNumber = typeof value === "number";
  const text = String(value).replace(/\s+/g, " ").trim(); // \s includes nbsp and narrow nbsp
  if (isNumber && !/^\d+(\.\d+)?$/.test(text)) return null; // NaN, Infinity, 1e21, negatives

  const start = text.search(/\d/);
  if (start === -1 || /[-−]\s?$/.test(text.slice(0, start))) return null;

  const digits = text.slice(start);
  const match = (isNumber ? null : GROUPED.exec(digits)) ?? PLAIN.exec(digits);
  if (!match) return null;

  const whole = match[1]!.replace(/\D/g, "");
  const decimals = (match[2] ?? "").padEnd(3, "0");
  const roundUp = decimals[2]! >= "5" ? 1 : 0;
  const minor = Number(whole + decimals.slice(0, 2)) + roundUp;

  return minor > 0 && minor <= MAX_MINOR_UNITS ? minor : null;
}
