import { setTimeout as sleep } from "node:timers/promises";

const DELAY_MS = 2_000;

/** When the next request to each host may start. */
const nextSlot = new Map<string, number>();

/** Waits until at least 2 s after the previous request to the same host. */
export async function waitForTurn(url: URL): Promise<void> {
  const now = Date.now();
  for (const [host, time] of nextSlot) if (time <= now) nextSlot.delete(host);

  // Reserve the slot before waiting, so parallel callers line up one after another.
  const slot = nextSlot.get(url.host) ?? now;
  nextSlot.set(url.host, slot + DELAY_MS);
  if (slot > now) await sleep(slot - now);
}
