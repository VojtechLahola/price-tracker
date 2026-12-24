import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  HOST: z.string().default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  NODE_ENV: z.string().default("development"),
  COOKIE_SECURE: z.stringbool().optional(),
  TRUST_PROXY: z.stringbool().default(false),
  CHECK_INTERVAL_MINUTES: z.coerce.number().int().min(1).max(7 * 24 * 60).default(360),
});

export function loadConfig(env: NodeJS.ProcessEnv) {
  // "KEY=" in a .env file means "not set", so the default should apply.
  const nonEmpty = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ""));
  const result = envSchema.safeParse(nonEmpty);
  if (!result.success) {
    throw new Error(`Invalid environment variables:\n${z.prettifyError(result.error)}`);
  }
  const values = result.data;
  return {
    databaseUrl: values.DATABASE_URL,
    host: values.HOST,
    port: values.PORT,
    cookieSecure: values.COOKIE_SECURE ?? values.NODE_ENV === "production",
    trustProxy: values.TRUST_PROXY,
    checkIntervalMinutes: values.CHECK_INTERVAL_MINUTES,
  };
}
