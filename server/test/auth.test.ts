import { createHash } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { clearDatabase, createTestApp, migrate, pool } from "./helpers.js";

beforeAll(migrate);
beforeEach(clearDatabase);
afterAll(() => pool.end());

const credentials = { email: "ada@example.com", password: "correct horse" };

test("running the migrations again changes nothing", async () => {
  await Promise.all([migrate(), migrate()]);
});

test("register sets a safe cookie and stores only hashes", async () => {
  const { app } = await createTestApp({ cookieSecure: true });
  const response = await app.inject({
    method: "POST", url: "/api/auth/register", payload: { ...credentials, email: " Ada@Example.com " },
  });
  expect(response.statusCode).toBe(201);
  expect(response.json()).toEqual({ user: { id: expect.any(String), email: "ada@example.com" } });
  const cookie = response.cookies[0]!;
  expect(cookie).toMatchObject({ name: "sid", httpOnly: true, sameSite: "Lax", secure: true, maxAge: 2_592_000 });

  const user = (await pool.query("SELECT password_hash FROM users")).rows[0];
  expect(user.password_hash).not.toContain(credentials.password);
  const session = (await pool.query("SELECT token_hash FROM sessions")).rows[0];
  expect(session.token_hash).toEqual(createHash("sha256").update(cookie.value).digest());
});

test("register rejects bad input and a taken email", async () => {
  const { app } = await createTestApp();
  const register = (payload?: object) => app.inject({ method: "POST", url: "/api/auth/register", payload });
  expect((await register()).statusCode).toBe(400);
  expect((await register({ ...credentials, email: "nope" })).json()).toEqual({ error: "Enter a valid email." });
  expect((await register({ ...credentials, password: "short" })).statusCode).toBe(400);
  expect((await register(credentials)).statusCode).toBe(201);
  expect((await register({ ...credentials, email: "ADA@example.com" })).statusCode).toBe(409);
});

test("login gives the same answer for a wrong password and an unknown email", async () => {
  const { app, registerUser } = await createTestApp();
  await registerUser(credentials.email);
  const login = (payload: object) => app.inject({ method: "POST", url: "/api/auth/login", payload });
  expect((await login(credentials)).statusCode).toBe(200);
  const wrongPassword = await login({ ...credentials, password: "wrong password" });
  const unknownEmail = await login({ ...credentials, email: "nobody@example.com" });
  expect(wrongPassword.statusCode).toBe(401);
  expect(unknownEmail.statusCode).toBe(401);
  expect(unknownEmail.body).toBe(wrongPassword.body);
});

test("logout and expiry end the session", async () => {
  const { registerUser } = await createTestApp();
  const ada = await registerUser("ada@example.com");
  const bob = await registerUser("bob@example.com");
  expect((await ada("GET", "/api/auth/me")).json().user.email).toBe("ada@example.com");

  expect((await ada("POST", "/api/auth/logout")).statusCode).toBe(204);
  expect((await ada("GET", "/api/auth/me")).statusCode).toBe(401);

  expect((await bob("GET", "/api/auth/me")).statusCode).toBe(200);
  await pool.query("UPDATE sessions SET expires_at = now()");
  expect((await bob("GET", "/api/auth/me")).statusCode).toBe(401);
});

test("everything else needs a session", async () => {
  const { app } = await createTestApp();
  for (const url of ["/api/auth/me", "/api/products", "/api/settings"]) {
    const response = await app.inject({ url, cookies: { sid: "made-up" } });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: "Please log in." });
  }
  expect((await app.inject("/api/health")).json()).toEqual({ ok: true });
  expect((await app.inject("/api/nothing")).json()).toEqual({ error: "Not found." });
});

test("login attempts are rate limited", async () => {
  const { app } = await createTestApp({ authRateLimit: 2 });
  const attempt = () => app.inject({ method: "POST", url: "/api/auth/login", payload: credentials });
  await attempt();
  await attempt();
  const third = await attempt();
  expect(third.statusCode).toBe(429);
  expect(third.json()).toEqual({ error: "Too many attempts. Please wait a minute." });
});
