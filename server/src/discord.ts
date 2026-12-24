export interface DiscordMessage { title: string; description: string; url?: string }
export type SendDiscord = (webhookUrl: string, message: DiscordMessage) => Promise<void>;

const HOSTS = new Set(["discord.com", "discordapp.com"]);

/** The server calls this URL itself, so nothing but a real Discord webhook may pass. */
export function isDiscordWebhookUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    url.protocol === "https:" &&
    HOSTS.has(url.host) && // host includes a non-default port, so those are rejected too
    url.username === "" && url.password === "" &&
    url.search === "" && url.hash === "" &&
    /^\/api\/webhooks\/\d+\/[\w-]+$/.test(url.pathname)
  );
}

export const sendDiscord: SendDiscord = async (webhookUrl, message) => {
  if (!isDiscordWebhookUrl(webhookUrl)) throw new Error("Not a Discord webhook URL");
  const response = await fetch(webhookUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      embeds: [{ ...message, title: message.title.slice(0, 256) }], // 256 is Discord's limit
      allowed_mentions: { parse: [] }, // a product called "@everyone" must not ping anyone
    }),
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error(`Discord answered with status ${response.status}`);
};
