import type { LookupAddress } from "node:dns";
import { lookup } from "node:dns/promises";
import type { LookupFunction } from "node:net";
import { Agent, fetch } from "undici";
import { isPublicAddress } from "./address.js";
import { ScrapeError } from "./errors.js";

export const USER_AGENT = "PriceTrackerBot/1.0 (+https://github.com/VojtechLahola/price-tracker)";
const MAX_REDIRECTS = 5;
const MAX_BYTES = 3 * 1024 * 1024;
const TIMEOUT_MS = 10_000;
const REDIRECT_STATUSES = [301, 302, 303, 307, 308];

export interface DownloadOptions {
  /** Runs before every request, redirects included. Its duration does not count towards the timeout. */
  beforeRequest?: (url: URL) => Promise<void>;
  htmlOnly?: boolean;
  timeoutMs?: number;
}

export interface Download {
  status: number;
  /** Address after redirects. */
  url: URL;
  /** Decoded body; empty unless the status is 2xx. */
  text: string;
}

/** Downloads a page from an untrusted URL. Every redirect hop is checked like the first one. */
export async function download(startUrl: string | URL, options: DownloadOptions = {}): Promise<Download> {
  let remainingMs = options.timeoutMs ?? TIMEOUT_MS;

  // All network steps share one time budget.
  async function timed<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const startedAt = Date.now();
    try {
      return await work(AbortSignal.timeout(Math.max(1, remainingMs)));
    } catch (error) {
      throw toScrapeError(error);
    } finally {
      remainingMs -= Date.now() - startedAt;
    }
  }

  let url = parseUrl(startUrl);
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    const addresses = await timed((signal) => resolveSafely(url, signal));
    await options.beforeRequest?.(url);
    const result = await timed((signal) => requestOnce(url, addresses, signal, options.htmlOnly ?? false));

    if (result.redirectTo === null) return { status: result.status, url, text: result.text };
    url = parseUrl(result.redirectTo, url);
  }
  throw new ScrapeError("FETCH_FAILED", "The shop redirected too many times.");
}

function parseUrl(input: string | URL, base?: URL): URL {
  let url: URL;
  try {
    url = new URL(input, base);
  } catch {
    throw new ScrapeError("INVALID_URL", "This is not a valid web address.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ScrapeError("INVALID_URL", "Only http and https addresses are supported.");
  }
  if (url.username || url.password) {
    throw new ScrapeError("INVALID_URL", "The address must not contain a user name or password.");
  }
  return url;
}

/** Resolves the host and refuses anything that is not on the public internet. */
async function resolveSafely(url: URL, signal: AbortSignal): Promise<LookupAddress[]> {
  const allowPrivate = process.env.ALLOW_PRIVATE_HOSTS === "true";

  // URL drops the port when it is the default one for the protocol.
  if (url.port !== "" && !allowPrivate) {
    throw new ScrapeError("BLOCKED_ADDRESS", "Addresses with a custom port are not allowed.");
  }

  const host = url.hostname.replace(/^\[|\]$/g, ""); // IPv6 literals come in brackets
  let addresses: LookupAddress[];
  try {
    addresses = await rejectOnAbort(lookup(host, { all: true }), signal);
  } catch (error) {
    if (signal.aborted) throw error;
    throw new ScrapeError("FETCH_FAILED", "The shop's address could not be found. Check the link for typos.");
  }

  if (!allowPrivate && !addresses.every(({ address }) => isPublicAddress(address))) {
    throw new ScrapeError("BLOCKED_ADDRESS", "This address is not on the public internet.");
  }
  return addresses;
}

type HopResult = { status: number; redirectTo: string | null; text: string };

async function requestOnce(
  url: URL, addresses: LookupAddress[], signal: AbortSignal, htmlOnly: boolean,
): Promise<HopResult> {
  // Connect only to the addresses checked above. A second DNS query could return
  // a different, private address (DNS rebinding).
  const agent = new Agent({ connect: { lookup: pinnedLookup(addresses) } });
  try {
    const response = await fetch(url, {
      dispatcher: agent,
      redirect: "manual",
      signal,
      headers: { "user-agent": USER_AGENT, "accept-language": "cs,en;q=0.8" },
    });
    const { status, headers } = response;

    const location = headers.get("location");
    if (REDIRECT_STATUSES.includes(status) && location) return { status, redirectTo: location, text: "" };
    if (!response.ok) return { status, redirectTo: null, text: "" };

    const contentType = headers.get("content-type") ?? "";
    if (htmlOnly && !/^\s*(text\/html|application\/xhtml\+xml)\s*(;|$)/i.test(contentType)) {
      throw new ScrapeError("FETCH_FAILED", "This link does not lead to a web page.");
    }
    const body = response.body ? await readLimited(response.body) : Buffer.alloc(0);
    return { status, redirectTo: null, text: decodeBody(body, contentType) };
  } finally {
    await agent.destroy(); // also drops bodies we did not read
  }
}

function pinnedLookup(addresses: LookupAddress[]): LookupFunction {
  return (_hostname, options, callback) => {
    if (options.all) callback(null, addresses);
    else callback(null, addresses[0]!.address, addresses[0]!.family);
  };
}

/** Counts bytes while streaming (after decompression), so Content-Length is never trusted. */
async function readLimited(body: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) throw new ScrapeError("TOO_LARGE", "The page is too large to read.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** Many Czech shops still use windows-1250, declared in the header or only in a meta tag. */
export function decodeBody(body: Buffer, contentType: string): string {
  const fromHeader = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1];
  const fromMeta = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(body.toString("latin1", 0, 4096))?.[1];
  try {
    return new TextDecoder(fromHeader ?? fromMeta ?? "utf-8").decode(body);
  } catch {
    return new TextDecoder().decode(body); // unknown charset name
  }
}

/** dns.lookup cannot be cancelled, so stop waiting for it instead. */
function rejectOnAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  const aborted = new Promise<never>((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  return Promise.race([promise, aborted]);
}

function toScrapeError(error: unknown): ScrapeError {
  if (error instanceof ScrapeError) return error;
  if (error instanceof Error && error.name === "TimeoutError") {
    return new ScrapeError("FETCH_FAILED", "The shop took too long to respond.");
  }
  return new ScrapeError("FETCH_FAILED", "Could not connect to the shop.");
}
