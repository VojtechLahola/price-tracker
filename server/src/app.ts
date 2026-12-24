import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import type { User } from "@price-tracker/shared";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import type pg from "pg";
import { ZodError } from "zod";
import type { CheckerDeps } from "./checker.js";
import type { SendDiscord } from "./discord.js";
import { HttpError } from "./errors.js";
import { authRoutes } from "./routes/auth.js";
import { productRoutes } from "./routes/products.js";
import { settingsRoutes } from "./routes/settings.js";
import type { ScrapeProduct } from "./scrape.types.js";
import { findSessionUser } from "./sessions.js";

declare module "fastify" {
  interface FastifyRequest { user: User | null }
}

export interface AppOptions {
  pool: pg.Pool;
  scrapeProduct: ScrapeProduct;
  sendDiscord: SendDiscord;
  checkIntervalMinutes?: number;
  cookieSecure?: boolean;
  /** Login and register attempts per minute and IP address. */
  authRateLimit?: number;
  /** Only set this behind a reverse proxy, otherwise clients can fake their IP address. */
  trustProxy?: boolean;
  /** Folder with the built frontend. */
  webDist?: string;
  logger?: boolean;
}

/** What the route files receive. */
export interface RouteDeps extends CheckerDeps { cookieSecure: boolean; authRateLimit: number }

/** The logged-in user. Only for routes behind the requireUser hook. */
export function currentUser(request: FastifyRequest): User {
  if (!request.user) throw new HttpError(401, "Please log in.");
  return request.user;
}

export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.logger ?? false,
    trustProxy: options.trustProxy ?? false,
    bodyLimit: 16 * 1024,
  });
  const deps: RouteDeps = {
    pool: options.pool,
    scrapeProduct: options.scrapeProduct,
    sendDiscord: options.sendDiscord,
    checkIntervalMinutes: options.checkIntervalMinutes ?? 360,
    cookieSecure: options.cookieSecure ?? false,
    authRateLimit: options.authRateLimit ?? 10,
    logError: (error, message) => app.log.error(error, message),
  };

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({ error: error.issues[0]?.message ?? "Invalid input." });
    }
    const { statusCode = 500, message } = error as { statusCode?: number; message?: string };
    if (statusCode === 429 && !(error instanceof HttpError)) {
      return reply.code(429).send({ error: "Too many attempts. Please wait a minute." });
    }
    if (statusCode >= 400 && statusCode < 500) return reply.code(statusCode).send({ error: message });
    if (error instanceof HttpError) return reply.code(statusCode).send({ error: message });
    // Details of unexpected errors belong in the log, not in the response.
    request.log.error(error);
    return reply.code(500).send({ error: "Something went wrong." });
  });

  app.addHook("onRequest", async (_request, reply) => {
    reply.header("x-content-type-options", "nosniff");
    reply.header("referrer-policy", "same-origin");
    reply.header("content-security-policy", "frame-ancestors 'none'");
  });

  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  app.decorateRequest("user", null);

  app.get("/api/health", async () => ({ ok: true }));
  await app.register(authRoutes(deps), { prefix: "/api/auth" });

  await app.register(async (loggedIn) => {
    loggedIn.addHook("onRequest", requireUser(options.pool));
    await loggedIn.register(productRoutes(deps), { prefix: "/api/products" });
    await loggedIn.register(settingsRoutes(deps), { prefix: "/api/settings" });
  });

  if (options.webDist) await app.register(fastifyStatic, { root: options.webDist });
  app.setNotFoundHandler((request, reply) => {
    const path = request.url.split("?")[0] ?? "";
    const isPage = request.method === "GET" && !/^\/(api|assets)(\/|$)/.test(path);
    // Page addresses such as /products/123 exist only in the frontend router.
    if (options.webDist && isPage) return reply.sendFile("index.html");
    return reply.code(404).send({ error: "Not found." });
  });

  return app;
}

/** Loads the user from the session cookie, or answers 401. */
export function requireUser(pool: pg.Pool) {
  return async (request: FastifyRequest) => {
    const token = request.cookies.sid;
    request.user = token ? await findSessionUser(pool, token) : null;
    if (!request.user) throw new HttpError(401, "Please log in.");
  };
}
