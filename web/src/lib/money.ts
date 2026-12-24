import type { Product } from "@price-tracker/shared";

/** Number format follows the browser, so a Czech visitor sees "1 299,00 Kč". */
const locale = () => (typeof navigator === "undefined" ? "en-GB" : navigator.language);

function formatter(currency: string, lang: string): Intl.NumberFormat {
  try {
    return new Intl.NumberFormat(lang, { style: "currency", currency, currencyDisplay: "narrowSymbol" });
  } catch {
    // An unknown currency code from a shop must not take the page down.
    return new Intl.NumberFormat(lang, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
}

export function minorDigits(currency: string): number {
  return formatter(currency, "en").resolvedOptions().maximumFractionDigits ?? 2;
}

export function formatMoney(minor: number, currency: string, lang = locale()): string {
  return formatter(currency, lang).format(minor / 10 ** minorDigits(currency));
}

export function moneyParts(minor: number, currency: string, lang = locale()): Intl.NumberFormatPart[] {
  return formatter(currency, lang).formatToParts(minor / 10 ** minorDigits(currency));
}

/** Short form for chart axes: no decimals unless the value needs them. */
export function formatAxis(minor: number, currency: string, lang = locale()): string {
  const digits = minorDigits(currency);
  const value = minor / 10 ** digits;
  return new Intl.NumberFormat(lang, {
    minimumFractionDigits: Number.isInteger(value) ? 0 : digits,
    maximumFractionDigits: digits,
  }).format(value);
}

/**
 * Reads a typed price into minor units. Accepts "1299,50", "1299.50", "1 299,50" and "1.299,50".
 * Returns null for anything else, including the ambiguous "1,299".
 */
export function parseMoney(input: string, digits = 2): number | null {
  const text = input.replace(/\s/g, "");
  const plain = /^(\d+)(?:[.,](\d+))?$/.exec(text);
  const grouped = /^(\d{1,3}(?:([.,])\d{3})+)(?!\2)[.,](\d{1,2})$/.exec(text);
  const whole = plain?.[1] ?? grouped?.[1]?.replace(/[.,]/g, "");
  const fraction = (plain ? plain[2] : grouped?.[3]) ?? "";
  if (whole === undefined || fraction.length > digits) return null;
  const minor = Number(whole + fraction.padEnd(digits, "0"));
  return Number.isSafeInteger(minor) && minor > 0 ? minor : null;
}

/** Minor units as editable text, e.g. 129950 -> "1299.50". */
export function toInput(minor: number | null, digits = 2): string {
  return minor === null ? "" : (minor / 10 ** digits).toFixed(digits);
}

/** What earns a product the yellow label, or null for a plain white one. */
export function deal(p: Pick<Product, "currentPrice" | "targetPrice" | "lowestPrice" | "highestPrice">): string | null {
  if (p.targetPrice !== null && p.currentPrice <= p.targetPrice) return "Target reached";
  if (p.currentPrice <= p.lowestPrice && p.lowestPrice < p.highestPrice) return "Lowest price so far";
  return null;
}
