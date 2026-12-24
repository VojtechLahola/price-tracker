import type { ScrapeErrorCode } from "./scrape.types.js";

/** Thrown by routes; the error handler in app.ts turns it into `{ error: message }`. */
export class HttpError extends Error {
  constructor(readonly statusCode: number, message: string) {
    super(message);
  }
}

const SCRAPE_MESSAGES: Record<ScrapeErrorCode, string> = {
  INVALID_URL: "This is not a valid product address.",
  BLOCKED_ADDRESS: "This address is not allowed.",
  ROBOTS_DISALLOWED: "This shop does not allow automated checks of this page.",
  FETCH_FAILED: "The shop's page could not be loaded.",
  TOO_LARGE: "The shop's page is too large to read.",
  PRICE_NOT_FOUND: "No price was found on this page.",
};

/** A user-friendly message for a ScrapeError, or null for any other error. */
export function scrapeErrorMessage(error: unknown): string | null {
  if (!(error instanceof Error) || !("code" in error)) return null;
  const code = String(error.code);
  return Object.hasOwn(SCRAPE_MESSAGES, code) ? SCRAPE_MESSAGES[code as ScrapeErrorCode] : null;
}
