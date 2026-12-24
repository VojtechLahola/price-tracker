import { DomHandler, type Document, type Element } from "domhandler";
import { findAll, getElementsByTagName, textContent } from "domutils";
import { parseDocument, Parser } from "htmlparser2";
import type { ScrapedProduct } from "../scrape.types.js";
import { parsePrice } from "./price.js";

type Json = Record<string, unknown>;
type Candidate = { [Key in keyof ScrapedProduct]: ScrapedProduct[Key] | null };
type Offer = Pick<Candidate, "price" | "currency" | "inStock">;

const MAX_NAME_LENGTH = 300;
// Pages are untrusted: these limits stop a hostile one from keeping the server busy.
const MAX_MICRODATA_PRODUCTS = 20;
const MAX_MICRODATA_PROPERTIES = 2_000;
const MAX_ANCESTORS = 100;
const MAX_DEPTH = 5_000;

/** Finds the product on a page, or returns null if it has no readable name, price and currency. */
export function extractProduct(html: string, pageUrl: string): ScrapedProduct | null {
  const page = parsePage(html);
  if (!page) return null;
  // Ordered from the most to the least reliable source.
  const candidates = [fromJsonLd(page, pageUrl), fromMicrodata(page, pageUrl), fromMetaTags(page, pageUrl)]
    .filter((candidate) => candidate !== null);

  const main = candidates.find((candidate) => candidate.price !== null);
  if (!main || main.price === null) return null;

  // Details missing next to the price are often present in another source.
  const sources = [main, ...candidates];
  const name = firstValue(sources.map((source) => source.name)) ?? cleanText(textContent(getElementsByTagName("title", page, true, 1)));
  const currency = firstValue(sources.map((source) => source.currency));
  if (!name || !currency) return null;

  return {
    name,
    price: main.price,
    currency,
    imageUrl: firstValue(sources.map((source) => source.imageUrl)),
    inStock: firstValue(sources.map((source) => source.inStock)),
  };
}

/** Parsing gets slower with every level of nesting, so give up on absurdly deep pages. */
class DepthLimitedHandler extends DomHandler {
  override onopentag(name: string, attributes: Record<string, string>): void {
    if (this.tagStack.length > MAX_DEPTH) throw new RangeError("The page is nested too deeply");
    super.onopentag(name, attributes);
  }
}

function parsePage(html: string): Document | null {
  const handler = new DepthLimitedHandler();
  try {
    new Parser(handler).end(html);
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
  return handler.root;
}

// ---------- JSON-LD ----------

function fromJsonLd(page: Document, pageUrl: string): Candidate | null {
  const products: Json[] = [];
  for (const script of getElementsByTagName("script", page, true)) {
    if (!script.attribs.type?.toLowerCase().includes("ld+json")) continue;
    try {
      products.push(...findProducts(JSON.parse(textContent(script))));
    } catch {
      // One broken block must not hide the valid ones.
    }
  }

  // A page may also describe related products; the one linking to this page is the main one.
  const candidates = pageMatchFirst(products, pageUrl).map((product) => readProduct(product, pageUrl));
  return candidates.find((candidate) => candidate.price !== null) ?? candidates[0] ?? null;
}

/** Follows only containers. Products under e.g. "isRelatedTo" are not the one being sold here. */
function findProducts(value: unknown, depth = 0): Json[] {
  if (depth > 10) return [];
  if (Array.isArray(value)) return value.flatMap((item) => findProducts(item, depth + 1));
  if (!isObject(value)) return [];
  if (hasType(value, "Product", "ProductGroup", "IndividualProduct", "ProductModel")) return [value];
  return [value["@graph"], value.mainEntity].flatMap((item) => findProducts(item, depth + 1));
}

function readProduct(product: Json, pageUrl: string): Candidate {
  const own = {
    name: cleanText(product.name),
    imageUrl: readImage(product.image, pageUrl),
    ...readOffers(product.offers, pageUrl),
  };

  const variants = pageMatchFirst(toObjects(product.hasVariant), pageUrl);
  const exactVariant = variants[0] && linksToPage(variants[0], pageUrl);
  if (variants.length === 0 || (own.price !== null && !exactVariant)) return own;

  const variant = variants
    .map((item) => ({
      name: cleanText(item.name),
      imageUrl: readImage(item.image, pageUrl),
      ...readOffers(item.offers, pageUrl),
    }))
    .find((item) => item.price !== null);
  if (!variant) return own;

  return {
    ...variant,
    name: variant.name ?? own.name,
    imageUrl: variant.imageUrl ?? own.imageUrl,
    currency: variant.currency ?? own.currency,
  };
}

function readOffers(value: unknown, pageUrl: string): Offer {
  const offers = pageMatchFirst(toObjects(value), pageUrl).map((offer) => readOffer(offer, pageUrl));
  return offers.find((offer) => offer.price !== null)
    ?? offers[0]
    ?? { price: null, currency: null, inStock: null };
}

function readOffer(offer: Json, pageUrl: string): Offer {
  // The crossed-out "before discount" price is not what the customer pays.
  const specification = toObjects(offer.priceSpecification)
    .find((item) => !/ListPrice|Strikethrough|SRP/i.test(String(item.priceType ?? "")));
  const nested = offer.offers === undefined ? null : readOffers(offer.offers, pageUrl);

  return {
    price: parsePrice(offer.lowPrice) ?? parsePrice(offer.price) ?? parsePrice(specification?.price)
      ?? nested?.price ?? null,
    currency: parseCurrency(offer.priceCurrency) ?? parseCurrency(specification?.priceCurrency)
      ?? nested?.currency ?? null,
    inStock: parseAvailability(offer.availability) ?? nested?.inStock ?? null,
  };
}

function readImage(value: unknown, pageUrl: string): string | null {
  for (const image of Array.isArray(value) ? value : [value]) {
    const url = resolveImage(isObject(image) ? image.url ?? image.contentUrl : image, pageUrl);
    if (url) return url;
  }
  return null;
}

function hasType(node: Json, ...types: string[]): boolean {
  return [node["@type"]].flat().some(
    (type) => typeof type === "string" && types.includes(type.replace(/^.*[/#:]/, "")),
  );
}

function pageMatchFirst(items: Json[], pageUrl: string): Json[] {
  const matching = items.filter((item) => linksToPage(item, pageUrl));
  return [...matching, ...items.filter((item) => !matching.includes(item))];
}

function linksToPage(item: Json, pageUrl: string): boolean {
  const links = [item.url, item["@id"], ...toObjects(item.offers).map((offer) => offer.url)];
  return links.some((link) => {
    if (typeof link !== "string" || !URL.canParse(link, pageUrl)) return false;
    const url = new URL(link, pageUrl);
    const page = new URL(pageUrl);
    return url.host === page.host && url.pathname === page.pathname && url.search === page.search;
  });
}

// ---------- Microdata ----------

function fromMicrodata(page: Document, pageUrl: string): Candidate | null {
  const products = findAll(
    (element) => "itemscope" in element.attribs && /schema\.org\/Product/.test(element.attribs.itemtype ?? ""),
    page.children,
  ).slice(0, MAX_MICRODATA_PRODUCTS);
  if (products.length === 0) return null;
  const properties = findAll((element) => "itemprop" in element.attribs, page.children)
    .slice(0, MAX_MICRODATA_PROPERTIES)
    .map((element) => ({ element, names: element.attribs.itemprop!.split(/\s+/), owner: findOwner(element) }));

  /** Finds a property of this item only, e.g. the product's name but not its brand's name. */
  const findProp = (item: Element | undefined, name: string) =>
    item && properties.find(({ owner, names }) => owner === item && names.includes(name))?.element;

  const candidates = products.map((product): Candidate => {
    const offer = findProp(product, "offers");
    // Some shops put the price directly on the product, without an Offer.
    const read = (name: string) => readProp(findProp(offer, name)) ?? readProp(findProp(product, name));

    return {
      name: cleanText(readProp(findProp(product, "name"))),
      price: parsePrice(read("lowPrice")) ?? parsePrice(read("price")),
      currency: parseCurrency(read("priceCurrency")),
      imageUrl: resolveImage(readProp(findProp(product, "image")), pageUrl),
      inStock: parseAvailability(read("availability")),
    };
  });
  return candidates.find((candidate) => candidate.price !== null) ?? candidates[0] ?? null;
}

/** The item that a property belongs to is its closest ancestor with "itemscope". */
function findOwner(element: Element): Element | null {
  let parent = element.parent;
  for (let steps = 0; parent && steps < MAX_ANCESTORS; steps++) {
    if ("attribs" in parent && "itemscope" in parent.attribs) return parent;
    parent = parent.parent;
  }
  return null;
}

function readProp(element: Element | undefined): string | null {
  if (!element) return null;
  const { content, href, src } = element.attribs;
  return content ?? href ?? src ?? textContent(element);
}

// ---------- Meta tags ----------

function fromMetaTags(page: Document, pageUrl: string): Candidate {
  const values = new Map<string, string>();
  for (const { attribs } of getElementsByTagName("meta", page, true)) {
    for (const key of [attribs.property, attribs.name]) {
      if (key && attribs.content !== undefined && !values.has(key)) values.set(key, attribs.content);
    }
  }
  const meta = (...names: string[]) => firstValue(names.map((name) => values.get(name) ?? null));
  return {
    name: cleanText(meta("og:title")),
    price: parsePrice(meta("product:sale_price:amount", "product:price:amount", "og:price:amount")),
    currency: parseCurrency(meta("product:sale_price:currency", "product:price:currency", "og:price:currency")),
    imageUrl: resolveImage(meta("og:image", "og:image:url"), pageUrl),
    inStock: parseAvailability(meta("product:availability", "og:availability")),
  };
}

// ---------- Shared helpers ----------

function parseCurrency(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim().toUpperCase();
  const symbols: Record<string, string> = { "KČ": "CZK", "€": "EUR", "$": "USD", "£": "GBP" };
  return symbols[text] ?? (/^[A-Z]{3}$/.test(text) ? text : null);
}

function parseAvailability(value: unknown): boolean | null {
  const raw = isObject(value) ? value["@id"] : value;
  if (typeof raw !== "string") return null;
  // "https://schema.org/InStock", "in stock" and "instock" all become "instock".
  const status = raw.replace(/^.*[/#:]/, "").replace(/[^a-z]/gi, "").toLowerCase();
  if (["instock", "limitedavailability", "onlineonly", "instoreonly"].includes(status)) return true;
  if (["outofstock", "oos", "soldout", "discontinued", "backorder", "preorder", "presale", "reserved"].includes(status)) {
    return false;
  }
  return null;
}

function resolveImage(value: unknown, pageUrl: string): string | null {
  if (typeof value !== "string" || !value.trim() || !URL.canParse(value, pageUrl)) return null;
  const url = new URL(value, pageUrl);
  return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
}

function cleanText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  // JSON-LD names often contain HTML entities such as &amp;
  const decoded = value.includes("&") ? textContent(parseDocument(value.replaceAll("<", "&lt;"))) : value;
  return decoded.replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LENGTH) || null;
}

function firstValue<T>(values: (T | null)[]): T | null {
  return values.find((value) => value !== null) ?? null;
}

function toObjects(value: unknown): Json[] {
  return [value].flat().filter(isObject);
}

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
