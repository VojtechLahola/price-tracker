import { ScrapeError } from "./errors.js";
import { download, type DownloadOptions } from "./fetch.js";

const BOT_NAME = "pricetrackerbot";
const CACHE_MS = 60 * 60 * 1000;

interface Rule { allow: boolean; pattern: string }

const cache = new Map<string, { rules: Promise<Rule[]>; expiresAt: number }>();

/** Throws ROBOTS_DISALLOWED if the site's robots.txt does not let us read this URL. */
export async function assertAllowedByRobots(
  url: URL, beforeRequest?: DownloadOptions["beforeRequest"],
): Promise<void> {
  const rules = await getRules(url.origin, beforeRequest);
  if (!isPathAllowed(rules, url.pathname + url.search)) {
    throw new ScrapeError("ROBOTS_DISALLOWED", "This shop does not allow automated reading of this page.");
  }
}

function getRules(origin: string, beforeRequest?: DownloadOptions["beforeRequest"]): Promise<Rule[]> {
  const now = Date.now();
  for (const [key, entry] of cache) if (entry.expiresAt <= now) cache.delete(key);

  const cached = cache.get(origin);
  if (cached) return cached.rules;

  // Caching the promise lets parallel checks of one shop share a single request.
  const rules = loadRules(origin, beforeRequest);
  cache.set(origin, { rules, expiresAt: now + CACHE_MS });
  // A short outage must not block the shop for a whole hour.
  rules.catch(() => cache.delete(origin));
  return rules;
}

async function loadRules(origin: string, beforeRequest?: DownloadOptions["beforeRequest"]): Promise<Rule[]> {
  const unavailable = new ScrapeError(
    "ROBOTS_DISALLOWED", "The shop's rules for bots (robots.txt) could not be read. Try again later.",
  );
  let response;
  try {
    response = await download(`${origin}/robots.txt`, { beforeRequest });
  } catch (error) {
    if (error instanceof ScrapeError && error.code === "BLOCKED_ADDRESS") throw error;
    throw unavailable;
  }
  if (response.status >= 400 && response.status < 500) return []; // no robots.txt: everything is allowed
  if (response.status < 200 || response.status >= 300) throw unavailable;
  return parseRobots(response.text);
}

/** Returns the rules for our bot, or the "*" rules if the file does not mention it. */
export function parseRobots(text: string): Rule[] {
  const own: Rule[] = [];
  const general: Rule[] = [];
  let mentionsUs = false;
  let agents: string[] = [];
  let readingAgents = false;

  for (const line of text.split(/\r\n|\r|\n/)) {
    const content = line.split("#", 1)[0]!;
    const colon = content.indexOf(":");
    if (colon === -1) continue;
    const field = content.slice(0, colon).trim().toLowerCase();
    const value = content.slice(colon + 1).trim();

    if (field === "user-agent") {
      if (!readingAgents) agents = []; // consecutive user-agent lines share one group
      readingAgents = true;
      const agent = value.split("/", 1)[0]!.trim().toLowerCase();
      agents.push(agent);
      if (agent === BOT_NAME) mentionsUs = true;
    } else if (field === "allow" || field === "disallow") {
      readingAgents = false;
      if (value === "") continue; // an empty "Disallow:" forbids nothing
      const rule = { allow: field === "allow", pattern: normalize(value) };
      if (agents.includes(BOT_NAME)) own.push(rule);
      if (agents.includes("*")) general.push(rule);
    }
  }
  return mentionsUs ? own : general;
}

/** The longest matching pattern wins; on a tie, allow wins (RFC 9309). */
export function isPathAllowed(rules: Rule[], path: string): boolean {
  const target = normalize(path);
  let best: Rule | null = null;
  for (const rule of rules) {
    if (!matches(rule.pattern, target)) continue;
    const longer = !best || rule.pattern.length > best.pattern.length;
    const tie = best !== null && rule.pattern.length === best.pattern.length;
    if (longer || (tie && rule.allow)) best = rule;
  }
  return best?.allow ?? true;
}

// Plain string search, not a RegExp: a hostile robots.txt with many "*" could make a RegExp extremely slow.
function matches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith("$");
  const parts = (anchored ? pattern.slice(0, -1) : pattern).split("*");
  const first = parts.shift()!;
  if (!path.startsWith(first)) return false;
  if (anchored && parts.length === 0) return path === first;

  const last = anchored ? parts.pop()! : "";
  let position = first.length;
  for (const part of parts) {
    const found = path.indexOf(part, position);
    if (found === -1) return false;
    position = found + part.length;
  }
  return path.length - last.length >= position && path.endsWith(last);
}

/** Makes "/košík", "/ko%c5%a1%c3%adk" and "/ko%C5%A1%C3%ADk" comparable. */
function normalize(path: string): string {
  return path
    .replace(/[^\x00-\x7f]+/g, encodeURIComponent)
    .replace(/%[0-9a-f]{2}/gi, (escape) => escape.toUpperCase());
}
