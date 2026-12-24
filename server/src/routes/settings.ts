import type { Settings } from "@price-tracker/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { currentUser, type RouteDeps } from "../app.js";
import { isDiscordWebhookUrl } from "../discord.js";
import { HttpError } from "../errors.js";

const INVALID_WEBHOOK = "Enter a Discord webhook address (https://discord.com/api/webhooks/...).";
const settingsBody = z.object({
  discordWebhookUrl: z.string(INVALID_WEBHOOK).trim().refine(isDiscordWebhookUrl, INVALID_WEBHOOK).nullable(),
}, INVALID_WEBHOOK);

export function settingsRoutes(deps: RouteDeps) {
  const { pool } = deps;

  async function getWebhook(userId: string): Promise<string | null> {
    const { rows } = await pool.query<{ discord_webhook_url: string | null }>(
      "SELECT discord_webhook_url FROM users WHERE id = $1",
      [userId],
    );
    return rows[0]?.discord_webhook_url ?? null;
  }

  return async (app: FastifyInstance) => {
    app.get("/", async (request) => {
      const settings: Settings = { discordWebhookUrl: await getWebhook(currentUser(request).id) };
      return { settings };
    });

    app.put("/", async (request) => {
      const settings: Settings = settingsBody.parse(request.body);
      await pool.query("UPDATE users SET discord_webhook_url = $2 WHERE id = $1", [
        currentUser(request).id, settings.discordWebhookUrl,
      ]);
      return { settings };
    });

    const limited = { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } };
    app.post("/test-alert", limited, async (request, reply) => {
      const webhookUrl = await getWebhook(currentUser(request).id);
      if (!webhookUrl) throw new HttpError(400, "Save a Discord webhook first.");
      try {
        await deps.sendDiscord(webhookUrl, {
          title: "Test alert",
          description: "Price Tracker can reach this channel.",
        });
      } catch (error) {
        deps.logError(error, "Test alert failed");
        throw new HttpError(502, "Discord did not accept the message. Check the webhook address.");
      }
      return reply.code(204).send();
    });
  };
}
