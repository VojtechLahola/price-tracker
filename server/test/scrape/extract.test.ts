import { describe, expect, test } from "vitest";
import { extractProduct } from "../../src/scrape/extract.js";

const PAGE = "https://shop.cz/p/mug?v=2";
const extract = (html: string) => extractProduct(html, PAGE);
const jsonLd = (data: unknown) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`;
const offer = (price: unknown, extra = {}) => ({ "@type": "Offer", price, priceCurrency: "CZK", ...extra });

describe("JSON-LD", () => {
  test("reads a product and resolves its relative image", () => {
    expect(extract(jsonLd({
      "@type": "Product", name: "Black &amp; White mug", image: ["/img/mug.jpg"],
      offers: offer("299.90", { availability: "https://schema.org/InStock" }),
    }))).toEqual({
      name: "Black & White mug", price: 29990, currency: "CZK",
      imageUrl: "https://shop.cz/img/mug.jpg", inStock: true,
    });
  });

  test("skips malformed blocks and searches @graph", () => {
    const html = '<script type="application/ld+json">{ broken </script>' + jsonLd({
      "@graph": [{ "@type": "WebSite", name: "Shop" }, { "@type": ["Product"], name: "Mug", offers: [offer(100)] }],
    });
    expect(extract(html)).toMatchObject({ name: "Mug", price: 10000 });
  });

  test("uses lowPrice of an AggregateOffer", () => {
    expect(extract(jsonLd({
      "@type": "Product", name: "Mug",
      offers: { "@type": "AggregateOffer", lowPrice: 90, highPrice: 150, priceCurrency: "EUR" },
    }))).toMatchObject({ price: 9000, currency: "EUR", inStock: null });
  });

  test("picks the variant that belongs to the page URL", () => {
    expect(extract(jsonLd({
      "@type": "ProductGroup", name: "Mug", image: { url: "https://cdn.cz/a.png" },
      hasVariant: [
        { "@type": "Product", name: "Mug red", offers: offer(100, { url: "/p/mug?v=1" }) },
        { "@type": "Product", name: "Mug blue", offers: offer(120, { url: "/p/mug?v=2" }) },
      ],
    }))).toMatchObject({ name: "Mug blue", price: 12000, imageUrl: "https://cdn.cz/a.png" });
  });

  test("prefers the product of this page over related products", () => {
    expect(extract(jsonLd([
      { "@type": "Product", name: "Related", url: "/p/other", offers: offer(1) },
      { "@type": "Product", name: "Mug", url: PAGE, offers: offer(2) },
    ]))?.name).toBe("Mug");
  });

  test("ignores the crossed-out list price", () => {
    expect(extract(jsonLd({
      "@type": "Product", name: "Mug",
      offers: {
        priceSpecification: [
          { price: 500, priceCurrency: "CZK", priceType: "https://schema.org/ListPrice" },
          { price: 400, priceCurrency: "CZK" },
        ],
      },
    }))?.price).toBe(40000);
  });
});

test("reads microdata without mixing in the brand's name", () => {
  expect(extract(`
    <div itemscope itemtype="https://schema.org/Product">
      <div itemprop="brand" itemscope itemtype="https://schema.org/Brand"><b itemprop="name">Brand</b></div>
      <h1 itemprop="name"> Mug </h1><img itemprop="image" src="mug.png">
      <div itemprop="offers" itemscope itemtype="https://schema.org/Offer">
        <span itemprop="price">1&nbsp;299,-</span><meta itemprop="priceCurrency" content="CZK">
        <link itemprop="availability" href="http://schema.org/OutOfStock">
      </div>
    </div>`)).toEqual({
    name: "Mug", price: 129900, currency: "CZK", imageUrl: "https://shop.cz/p/mug.png", inStock: false,
  });
});

test("falls back to meta tags and rejects non-http images", () => {
  expect(extract(`
    <meta property="og:title" content="Mug"><meta property="og:image" content="data:image/png;base64,AAAA">
    <meta property="product:price:amount" content="1.299,00">
    <meta property="product:price:currency" content="CZK">
    <meta property="product:availability" content="in stock">`)).toEqual({
    name: "Mug", price: 129900, currency: "CZK", imageUrl: null, inStock: true,
  });
});

test("fills missing details from another source", () => {
  const html = jsonLd({ "@type": "Product", name: "Mug", offers: { price: 10 } })
    + '<meta property="product:price:currency" content="EUR">';
  expect(extract(html)).toMatchObject({ price: 1000, currency: "EUR" });
});

test("returns null when there is no price or no currency", () => {
  expect(extract("<title>Contact</title>")).toBeNull();
  expect(extract(jsonLd({ "@type": "Product", name: "Mug", offers: { price: 10 } }))).toBeNull();
});

describe("hostile pages", () => {
  test("handles very deep nesting quickly", () => {
    const depth = 100_000;
    const html = `${'<div itemscope itemtype="https://schema.org/Product" itemprop="name">'.repeat(depth)}`;
    const startedAt = Date.now();
    expect(extractProduct(html, "https://shop.example/p")).toBeNull();
    expect(Date.now() - startedAt).toBeLessThan(3_000);
  });
});
