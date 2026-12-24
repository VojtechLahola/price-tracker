/** Contract between the scraping module (src/scrape) and the rest of the server. */
export interface ScrapedProduct {
  name: string;
  /** Integer minor units. */
  price: number;
  currency: string;
  imageUrl: string | null;
  inStock: boolean | null;
}

export type ScrapeErrorCode =
  | "INVALID_URL" | "BLOCKED_ADDRESS" | "ROBOTS_DISALLOWED"
  | "FETCH_FAILED" | "TOO_LARGE" | "PRICE_NOT_FOUND";

/** src/scrape/index.ts exports `scrapeProduct: ScrapeProduct` and `class ScrapeError extends Error { code: ScrapeErrorCode }`. */
export type ScrapeProduct = (url: string) => Promise<ScrapedProduct>;
