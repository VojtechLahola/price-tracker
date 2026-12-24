import type { ScrapeErrorCode } from "../scrape.types.js";

/** The message is written for end users; `code` is for program logic. */
export class ScrapeError extends Error {
  constructor(readonly code: ScrapeErrorCode, message: string) {
    super(message);
    this.name = "ScrapeError";
  }
}
