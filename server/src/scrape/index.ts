import type { ScrapeProduct } from "../scrape.types.js";
import { ScrapeError } from "./errors.js";
import { extractProduct } from "./extract.js";
import { download } from "./fetch.js";
import { waitForTurn } from "./hostQueue.js";
import { assertAllowedByRobots } from "./robots.js";

export { ScrapeError };

export const scrapeProduct: ScrapeProduct = async (url) => {
  const page = await download(url, {
    htmlOnly: true,
    beforeRequest: async (target) => {
      await assertAllowedByRobots(target, waitForTurn);
      await waitForTurn(target);
    },
  });
  if (page.status < 200 || page.status >= 300) {
    throw new ScrapeError("FETCH_FAILED", describeStatus(page.status));
  }

  const product = extractProduct(page.text, page.url.href);
  if (!product) throw new ScrapeError("PRICE_NOT_FOUND", "No product price was found on this page.");
  return product;
};

function describeStatus(status: number): string {
  if (status === 404 || status === 410) return "This product page no longer exists.";
  if (status === 401 || status === 403 || status === 429) return "The shop refused to show us this page.";
  return `The shop returned an error (${status}). Try again later.`;
}
