// A tiny fake shop for trying the tracker locally: node demo/shop.mjs
// The server must run with ALLOW_PRIVATE_HOSTS=true, because this shop lives on localhost.
import { createServer } from "node:http";

const PORT = 4000;
const ORIGIN = `http://localhost:${PORT}`;

const products = [
  { slug: "desk-lamp", name: "Brindle Desk Lamp", price: 1290, color: "#e0a526",
    shape: '<path d="M70 150h60M100 150V90L70 60" stroke="#333" stroke-width="6" fill="none"/><path d="M50 75l30-35 20 30z" fill="#333"/>' },
  { slug: "headphones", name: "Brindle Studio Headphones", price: 3490, color: "#5b8def",
    shape: '<path d="M55 115V95a45 45 0 0190 0v20" stroke="#222" stroke-width="8" fill="none"/><rect x="45" y="105" width="22" height="42" rx="8" fill="#222"/><rect x="133" y="105" width="22" height="42" rx="8" fill="#222"/>' },
  { slug: "mug", name: "Brindle Stoneware Mug", price: 349, color: "#6fae8c",
    shape: '<rect x="60" y="60" width="65" height="85" rx="8" fill="#fff"/><path d="M125 80h12a14 14 0 010 42h-12" stroke="#fff" stroke-width="8" fill="none"/>' },
  { slug: "backpack", name: "Brindle Day Backpack", price: 2190, color: "#d9735b",
    shape: '<path d="M85 55a15 15 0 0130 0" stroke="#3b2a26" stroke-width="6" fill="none"/><rect x="60" y="55" width="80" height="95" rx="20" fill="#3b2a26"/><rect x="72" y="105" width="56" height="32" rx="6" fill="#d9735b"/>' },
];

const image = (product) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="${product.color}"/>${product.shape}</svg>`;

/** A new price on every visit: up to 20 % below or 10 % above the normal one. */
const randomPrice = (product) => Math.round(product.price * (0.8 + Math.random() * 0.3));

const layout = (title, body, head = "") => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>${head}
<style>body{font:18px system-ui;max-width:720px;margin:40px auto;padding:0 16px}svg{width:200px;border-radius:12px}ul{list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:24px}</style>
</head><body>${body}</body></html>`;

const homePage = () => layout("Brindle", `<h1>Brindle</h1><p>A demo shop. Nothing here is for sale.</p><ul>${products
  .map((product) => `<li><a href="/products/${product.slug}">${image(product)}<br>${product.name}</a></li>`)
  .join("")}</ul>`);

function productPage(product) {
  const price = randomPrice(product);
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    image: `${ORIGIN}/images/${product.slug}.svg`,
    offers: {
      "@type": "Offer", price: price.toFixed(2), priceCurrency: "CZK",
      availability: "https://schema.org/InStock", url: `${ORIGIN}/products/${product.slug}`,
    },
  };
  return layout(
    product.name,
    `<p><a href="/">Brindle</a></p>${image(product)}<h1>${product.name}</h1><p><strong>${price} Kč</strong></p>`,
    `<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>`,
  );
}

function respond(path) {
  if (path === "/") return [200, "text/html", homePage()];
  if (path === "/robots.txt") return [200, "text/plain", "User-agent: *\nAllow: /\n"];
  const [, folder, file] = path.match(/^\/(products|images)\/([\w-]+)(?:\.svg)?$/) ?? [];
  const product = products.find((item) => item.slug === file);
  if (!product) return [404, "text/html", layout("Not found", "<h1>Not found</h1>")];
  return folder === "images"
    ? [200, "image/svg+xml", image(product)]
    : [200, "text/html", productPage(product)];
}

createServer((request, response) => {
  const [status, type, body] = respond((request.url ?? "/").split("?")[0]);
  response.writeHead(status, { "content-type": `${type}; charset=utf-8`, "cache-control": "no-store" });
  response.end(body);
}).listen(PORT, "localhost", () => {
  console.log(`Demo shop: ${ORIGIN}`);
  for (const product of products) console.log(`  ${ORIGIN}/products/${product.slug}`);
});
