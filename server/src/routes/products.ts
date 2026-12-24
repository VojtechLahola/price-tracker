import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { currentUser, type RouteDeps } from "../app.js";
import { checkProduct } from "../checker.js";
import { HttpError, scrapeErrorMessage } from "../errors.js";
import * as products from "../products.js";

const targetPrice = z.int("The target price must be a whole number of minor units.")
  .positive("The target price must be above zero.").nullable().optional();

const createBody = z.object({
  url: z.string("Enter a product address.").trim().max(2048, "This address is too long.")
    .refine((value) => URL.canParse(value) && /^https?:$/.test(new URL(value).protocol), "Enter a full http(s) address."),
  targetPrice,
}, "Enter a product address.");

const updateBody = z.object({
  name: z.string("Enter a name.").trim().min(1, "The name cannot be empty.").max(300, "The name is too long.").optional(),
  targetPrice,
  active: z.boolean("Active must be true or false.").optional(),
}, "Nothing to change.");

const notFound = () => new HttpError(404, "Product not found.");

function productId(request: FastifyRequest): string {
  const { id } = request.params as { id: string };
  // Postgres would raise an error for a malformed uuid.
  if (!z.uuid().safeParse(id).success) throw notFound();
  return id;
}

/** The part after # never reaches the shop, so it must not make two addresses look different. */
function normalizeUrl(value: string): URL {
  const url = new URL(value);
  url.hash = "";
  return url;
}

export function productRoutes(deps: RouteDeps) {
  const { pool } = deps;
  // Adding a product makes the server fetch a page, so one client may not do it endlessly.
  const limited = { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } };

  return async (app: FastifyInstance) => {
    app.get("/", async (request) => ({ products: await products.listProducts(pool, currentUser(request).id) }));

    app.post("/", limited, async (request, reply) => {
      const userId = currentUser(request).id;
      const body = createBody.parse(request.body);
      const url = normalizeUrl(body.url);
      const alreadyTracked = () => new HttpError(409, "You already track this product.");
      if (await products.isTracked(pool, userId, url.href)) throw alreadyTracked();

      const scraped = await deps.scrapeProduct(url.href).catch((error: unknown) => {
        const message = scrapeErrorMessage(error);
        throw message ? new HttpError(422, message) : error;
      });
      const product = await products.insertProduct(pool, userId, {
        url: url.href,
        shop: url.hostname.replace(/^www\./, ""),
        targetPrice: body.targetPrice ?? null,
        scraped,
        checkIntervalMinutes: deps.checkIntervalMinutes,
      });
      if (!product) throw alreadyTracked();
      return reply.code(201).send({ product });
    });

    app.get("/:id", async (request) => {
      const userId = currentUser(request).id;
      const id = productId(request);
      const product = await products.getProduct(pool, userId, id);
      if (!product) throw notFound();
      return { product, history: await products.getHistory(pool, userId, id) };
    });

    app.patch("/:id", async (request) => {
      const id = productId(request);
      const product = await products.updateProduct(pool, currentUser(request).id, id, updateBody.parse(request.body));
      if (!product) throw notFound();
      return { product };
    });

    app.delete("/:id", async (request, reply) => {
      if (!(await products.deleteProduct(pool, currentUser(request).id, productId(request)))) throw notFound();
      return reply.code(204).send();
    });

    app.post("/:id/check", async (request) => {
      const userId = currentUser(request).id;
      const id = productId(request);
      const product = await products.getProduct(pool, userId, id);
      if (!product) throw notFound();
      if (!(await products.reserveManualCheck(pool, userId, id))) {
        throw new HttpError(429, "This product was checked less than a minute ago.");
      }
      await checkProduct(deps, product);
      const updated = await products.getProduct(pool, userId, id);
      if (!updated) throw notFound();
      return { product: updated };
    });
  };
}
