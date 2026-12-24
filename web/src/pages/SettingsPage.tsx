import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, messageOf } from "../api";
import { Field, LoadError, Notice } from "../components/ui";
import { safeUrl } from "../lib/format";

type Message = { tone: "error" | "ok"; text: string } | null;

export function SettingsPage() {
  const [saved, setSaved] = useState<string | null>();
  const [webhook, setWebhook] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState<"save" | "test" | null>(null);

  const accept = (url: string | null) => {
    setSaved(url);
    setWebhook(url ?? "");
  };
  const load = useCallback(() => {
    setLoadError(null);
    api.settings().then((res) => accept(res.settings.discordWebhookUrl), (e: unknown) => setLoadError(messageOf(e)));
  }, []);
  useEffect(load, [load]);

  async function run(kind: "save" | "test", action: () => Promise<string>) {
    setBusy(kind);
    setMessage(null);
    try {
      setMessage({ tone: "ok", text: await action() });
    } catch (e) {
      setMessage({ tone: "error", text: messageOf(e) });
    } finally {
      setBusy(null);
    }
  }

  function save(e: FormEvent) {
    e.preventDefault();
    const value = webhook.trim() || null;
    const invalid = value !== null && !safeUrl(value)?.startsWith("https://");
    setFieldError(invalid ? "Paste the full webhook address, starting with https://" : null);
    if (invalid) return;
    void run("save", async () => {
      accept((await api.saveSettings({ discordWebhookUrl: value })).settings.discordWebhookUrl);
      return value ? "Webhook saved." : "Webhook removed. You won't get alerts.";
    });
  }

  const test = () => run("test", async () => {
    await api.testAlert();
    return "Test alert sent. Look in your Discord channel.";
  });

  const unsaved = webhook.trim() !== (saved ?? "");

  return (
    <>
      <title>Settings | Price Tracker</title>
      <h1>Settings</h1>
      <section className="settings" aria-labelledby="alerts">
        <h2 id="alerts">Discord alerts</h2>
        {loadError ? <LoadError message={loadError} onRetry={load} />
          : saved === undefined ? <p role="status">Loading settings…</p>
          : (
            <>
              <p>
                Price alerts arrive in a Discord channel you choose. In Discord, open the channel's settings,
                then Integrations, then Webhooks. Create a webhook and copy its URL here.
              </p>
              <form onSubmit={save} noValidate>
                <Field label="Webhook URL" type="url" autoComplete="off" spellCheck={false} placeholder="https://discord.com/api/webhooks/"
                  value={webhook} onChange={(e) => setWebhook(e.target.value)} error={fieldError}
                  hint="Anyone with this address can post to your channel, so keep it private." />
                <div className="actions">
                  <button className="button button-primary" disabled={busy !== null || !unsaved}>{busy === "save" ? "Saving…" : "Save webhook"}</button>
                  <button type="button" className="button" onClick={test} disabled={busy !== null || !saved || unsaved}>{busy === "test" ? "Sending…" : "Send test alert"}</button>
                </div>
                {message && <Notice tone={message.tone}>{message.text}</Notice>}
              </form>
            </>
          )}
      </section>
    </>
  );
}
