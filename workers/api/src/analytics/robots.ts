import type { RobotsGate } from "./types.ts";

/** Plain, with no personal details. Sent on every request the public page source makes. */
export const USER_AGENT = "day35-analytics/0.1 (+https://build40for40.com/day35/)";
/** The product token robots.txt files can address us by. */
const PRODUCT_TOKEN = "day35-analytics";

interface Rule {
  allow: boolean;
  pattern: string;
}

/** Rules for the best matching group: ours if there is one, else `*`. */
export function parseRobots(text: string): Rule[] {
  const groups: { agents: string[]; rules: Rule[] }[] = [];
  let current: { agents: string[]; rules: Rule[] } | null = null;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (field === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if ((field === "allow" || field === "disallow") && current) {
      lastWasAgent = false;
      if (value) current.rules.push({ allow: field === "allow", pattern: value });
    } else {
      lastWasAgent = false;
    }
  }
  const ours = groups.filter((g) => g.agents.some((a) => a !== "*" && PRODUCT_TOKEN.startsWith(a)));
  const chosen = ours.length > 0 ? ours : groups.filter((g) => g.agents.includes("*"));
  return chosen.flatMap((g) => g.rules);
}

function matches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith("$");
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const source = body
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${source}${anchored ? "$" : ""}`).test(path);
}

/** The longest matching rule wins, and Allow beats Disallow when they are the same length. No match means allowed. */
export function isAllowed(rules: Rule[], path: string): boolean {
  let best: Rule | null = null;
  for (const rule of rules) {
    if (!matches(rule.pattern, path)) continue;
    if (!best || rule.pattern.length > best.pattern.length || (rule.pattern.length === best.pattern.length && rule.allow)) best = rule;
  }
  return best ? best.allow : true;
}

/** Fetches each host's robots.txt at most once, for as long as the gate lives (one collection run). */
export function createRobotsGate(fetchFn: typeof fetch): RobotsGate {
  const cache = new Map<string, Promise<Rule[] | "unreachable">>();

  async function load(origin: string): Promise<Rule[] | "unreachable"> {
    try {
      const response = await fetchFn(`${origin}/robots.txt`, {
        headers: { "User-Agent": USER_AGENT, Accept: "text/plain" },
        signal: AbortSignal.timeout(5000),
      });
      if (response.status >= 400 && response.status < 500) return [];
      if (!response.ok) return "unreachable";
      return parseRobots((await response.text()).slice(0, 500_000));
    } catch {
      return "unreachable";
    }
  }

  return {
    async check(url) {
      let rules = cache.get(url.origin);
      if (!rules) {
        rules = load(url.origin);
        cache.set(url.origin, rules);
      }
      const resolved = await rules;
      if (resolved === "unreachable") return "unreachable";
      return isAllowed(resolved, url.pathname + url.search) ? "allowed" : "disallowed";
    },
  };
}
