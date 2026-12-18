import { cleanMetrics, type Metrics } from "../metrics.ts";
import { parseStructuredData, parseYouTube } from "../parsers.ts";
import { USER_AGENT } from "../robots.ts";
import type { AssetRef, MetricSource, NotAvailableReason, Platform, SourceContext, SourceResult } from "../types.ts";

/**
 * What the public page can do per platform. "youtube" reads the watch page, "structured" reads schema.org data the page
 * publishes, "none" never makes a request because the platform shows nobody its counts without a login or a key.
 */
const STRATEGY: Record<Platform, "youtube" | "structured" | "none"> = {
  youtube: "youtube",
  linkedin: "structured",
  website: "structured",
  newsletter: "structured",
  spotify: "none",
  apple_podcasts: "none",
  instagram: "none",
  tiktok: "none",
  x: "none",
  other: "none",
};

/** Hosts a platform's links must be on, so a wrong or hostile link can't make us fetch somewhere else. */
const HOSTS: Partial<Record<Platform, RegExp>> = {
  youtube: /(^|\.)(youtube\.com|youtu\.be)$/,
  linkedin: /(^|\.)linkedin\.com$/,
};

const MAX_BYTES = 2_000_000;
const TIMEOUT_MS = 8000;

const fail = (reason: NotAvailableReason, detail?: string): SourceResult => ({ ok: false, reason, ...(detail ? { detail } : {}) });

async function readCapped(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
  }
  await reader.cancel().catch(() => undefined);
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

function parsePublicUrl(raw: string, platform: Platform): URL | SourceResult {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return fail("not_found", "The link isn't a valid URL");
  }
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return fail("not_found", "Only plain https links are read");
  const hosts = HOSTS[platform];
  if (hosts && !hosts.test(url.hostname)) return fail("not_found", `The link isn't on ${platform}`);
  return url;
}

async function fetchPage(url: URL, ctx: SourceContext): Promise<Response | SourceResult> {
  let response: Response;
  try {
    response = await ctx.fetch(url.toString(), {
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml", "Accept-Language": "en" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    return fail("fetch_failed", error instanceof Error ? error.name : "network error");
  }
  const final = response.url ? new URL(response.url) : url;
  // A sign-in wall is the platform telling us to stop. We don't go any further.
  if (/\/(authwall|login|signin|uas\/login)\b/.test(final.pathname)) return fail("blocked_by_platform", "Redirected to a sign-in page");
  if (response.status === 404 || response.status === 410) return fail("not_found");
  if (response.status === 401 || response.status === 403 || response.status === 999) return fail("blocked_by_platform", `HTTP ${response.status}`);
  if (response.status === 429) return fail("rate_limited");
  if (!response.ok) return fail("fetch_failed", `HTTP ${response.status}`);
  if (!/html|xml/i.test(response.headers.get("Content-Type") ?? "")) return fail("parse_failed", "Not a web page");
  return response;
}

export const publicPage: MetricSource = {
  id: "public-page",
  label: "Public page",
  priority: 10,
  covers: Object.keys(STRATEGY) as Platform[],
  implemented: true,
  unlocks: [],

  async fetch(asset: AssetRef, ctx: SourceContext): Promise<SourceResult> {
    const strategy = STRATEGY[asset.platform] ?? "none";
    if (strategy === "none") return fail("no_public_numbers", `${asset.platform} doesn't show counts to a signed-out visitor`);

    const url = parsePublicUrl(asset.url, asset.platform);
    if (!(url instanceof URL)) return url;

    const gate = await ctx.robots.check(url);
    if (gate === "disallowed") return fail("blocked_by_robots");
    if (gate === "unreachable") return fail("fetch_failed", "robots.txt could not be read");

    const page = await fetchPage(url, ctx);
    if (!(page instanceof Response)) return page;

    let html: string;
    try {
      html = await readCapped(page);
    } catch {
      return fail("fetch_failed", "The page stopped loading");
    }

    const found: Metrics | null = strategy === "youtube" ? parseYouTube(html) : parseStructuredData(html);
    const metrics = found ? cleanMetrics(found) : {};
    if (Object.keys(metrics).length === 0) return fail(strategy === "youtube" ? "parse_failed" : "nothing_visible");
    return { ok: true, captured_at: ctx.now().toISOString(), metrics };
  },
};
