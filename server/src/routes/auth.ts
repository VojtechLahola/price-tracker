import type { User } from "@price-tracker/shared";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { currentUser, requireUser, type RouteDeps } from "../app.js";
import { HttpError } from "../errors.js";
import { hashPassword, verifyPassword } from "../passwords.js";
import { createSession, deleteSession, SESSION_DAYS } from "../sessions.js";

const email = z.string("Enter your email.").trim().toLowerCase()
  .pipe(z.email("Enter a valid email.").max(254, "This email is too long."));
const registerBody = z.object({
  email,
  password: z.string("Enter a password.")
    .min(8, "The password must have at least 8 characters.")
    .max(200, "The password is too long."),
}, "Enter your email and password.");
const loginBody = z.object({
  email,
  password: z.string("Enter your password.").max(200, "The password is too long."),
}, "Enter your email and password.");

export function authRoutes(deps: RouteDeps) {
  const { pool } = deps;
  const cookieOptions = { path: "/", httpOnly: true, sameSite: "lax", secure: deps.cookieSecure } as const;
  const limited = { config: { rateLimit: { max: deps.authRateLimit, timeWindow: "1 minute" } } };

  async function startSession(reply: FastifyReply, user: User): Promise<void> {
    const token = await createSession(pool, user.id);
    reply.setCookie("sid", token, { ...cookieOptions, maxAge: SESSION_DAYS * 24 * 60 * 60 });
  }

  return async (app: FastifyInstance) => {
    app.post("/register", limited, async (request, reply) => {
      const body = registerBody.parse(request.body);
      const { rows } = await pool.query<User>(
        "INSERT INTO users (email, password_hash) VALUES ($1, $2) ON CONFLICT (email) DO NOTHING RETURNING id, email",
        [body.email, await hashPassword(body.password)],
      );
      const user = rows[0];
      if (!user) throw new HttpError(409, "This email is already registered.");
      await startSession(reply, user);
      return reply.code(201).send({ user });
    });

    app.post("/login", limited, async (request, reply) => {
      const body = loginBody.parse(request.body);
      const { rows } = await pool.query<User & { password_hash: string }>(
        "SELECT id, email, password_hash FROM users WHERE email = $1",
        [body.email],
      );
      const row = rows[0];
      const matches = await verifyPassword(body.password, row?.password_hash);
      if (!row || !matches) throw new HttpError(401, "Wrong email or password.");
      const user: User = { id: row.id, email: row.email };
      await startSession(reply, user);
      return { user };
    });

    const loggedIn = { onRequest: requireUser(pool) };

    app.post("/logout", loggedIn, async (request, reply) => {
      if (request.cookies.sid) await deleteSession(pool, request.cookies.sid);
      reply.clearCookie("sid", cookieOptions);
      return reply.code(204).send();
    });

    app.get("/me", loggedIn, async (request) => ({ user: currentUser(request) }));
  };
}
