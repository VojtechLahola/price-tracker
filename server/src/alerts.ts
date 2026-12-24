import type { DiscordMessage } from "./discord.js";

/**
 * With a target: alert only when the price crosses it, so a price that stays low is reported once.
 * Without a target: alert on every drop.
 */
export function shouldAlert(oldPrice: number, newPrice: number, targetPrice: number | null): boolean {
  if (targetPrice === null) return newPrice < oldPrice;
  return oldPrice > targetPrice && newPrice <= targetPrice;
}

export function formatPrice(minorUnits: number, currency: string): string {
  const format = new Intl.NumberFormat("en-US", { style: "currency", currency });
  // CZK and EUR have 2 decimals, JPY has 0.
  const decimals = format.resolvedOptions().maximumFractionDigits ?? 2;
  return format.format(minorUnits / 10 ** decimals);
}

export function priceDropMessage(product: {
  name: string; shop: string; url: string; currency: string;
  oldPrice: number; newPrice: number; targetPrice: number | null;
}): DiscordMessage {
  const money = (price: number) => formatPrice(price, product.currency);
  const target = product.targetPrice === null ? "" : ` Your target was ${money(product.targetPrice)}.`;
  return {
    title: product.name,
    url: product.url,
    description: `Now ${money(product.newPrice)} at ${product.shop}, down from ${money(product.oldPrice)}.${target}`,
  };
}
