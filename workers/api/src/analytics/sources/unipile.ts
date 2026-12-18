import { cleanMetrics, type Metrics } from "../metrics.ts";
import type { AssetRef, MetricSource, NotAvailableReason, SourceContext, SourceResult } from "../types.ts";

const MAX_BYTES = 1_000_000;
const TIMEOUT_MS = 8000;

const fail = (reason: NotAvailableReason, detail?: string): SourceResult => ({ ok: false, reason, ...(detail ? { detail } : {}) });

/** Unipile account ids are short opaque strings. Anything else is refused before it goes near a URL. */
export const UNIPILE_ACCOUNT_ID = /^[A-Za-z0-9_-]{6,64}$/;

/**
 * A tenant's Unipile DSN is a host and port like `api1.unipile.com:13111`, with or without `https://`. Only a subdomain of
 * unipile.com is accepted, so a saved connection can never make us call somewhere else with the tenant's key.
 * Returns the lower case `host[:port]`, or null.
 */
export function parseUnipileDsn(dsn: string): string | null {
  const host = dsn.trim().replace(/^https:\/\//i, "").replace(/\/+$/, "").toLowerCase();
  const match = /^([a-z0-9-]+(?:\.[a-z0-9-]+)*)\.unipile\.com(?::(\d{1,5}))?$/.exec(host);
  if (!match) return null;
  if (match[2] && (Number(match[2]) < 1 || Number(match[2]) > 65535)) return null;
  return host;
}

/**
 * The id Unipile wants for a LinkedIn post: the numeric id from the link's activity segment (`...-activity-123-abcd`,
 * `urn:li:activity:123`), or a `urn:li:ugcPost:ID` / `urn:li:share:ID` taken from the link as it is.
 */
export function linkedinPostId(rawUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (!/(^|\.)linkedin\.com$/.test(url.hostname)) return null;
  let path = url.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    // keep the raw path
  }
  const urn = /urn:li:(ugcPost|share):(\d{6,25})/.exec(path);
  if (urn) return `urn:li:${urn[1]}:${urn[2]}`;
  const activity = /activity[-:](\d{6,25})/.exec(path);
  return activity ? activity[1]! : null;
}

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

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const num = (value: unknown): number | undefined => (typeof value === "number" ? value : undefined);

/**
 * Unipile's LinkedIn post object to our metrics. A field that is missing is left out (not measured), never zero.
 * `views` prefers the `analytics` object's own impressions when it has them, else the post's `impressions_counter`.
 */
export function mapLinkedinPost(post: Record<string, unknown>): Metrics {
  const analytics = isRecord(post.analytics) ? post.analytics : {};
  return cleanMetrics({
    views: num(analytics.impressions) ?? num(post.impressions_counter),
    likes: num(post.reaction_counter),
    comments: num(post.comment_counter),
    shares: num(post.repost_counter),
    link_clicks: num(analytics.clicks),
    new_followers: num(analytics.followers_gained_from_this_post),
  });
}

export const unipile: MetricSource = {
  id: "unipile",
  label: "Unipile",
  priority: 80,
  covers: ["linkedin"],
  implemented: true,
  unlocks: ["views (impressions) when LinkedIn reports them", "likes, comments and reposts for posts the public page can't show", "link_clicks and new_followers when LinkedIn reports them (possibly only for your own posts)"],

  async fetch(asset: AssetRef, ctx: SourceContext): Promise<SourceResult> {
    const access = ctx.unipile;
    if (!access?.dsn || !access.apiKey || !access.accountId) return fail("not_connected", "No Unipile account is connected");
    const host = parseUnipileDsn(access.dsn);
    if (!host) return fail("not_connected", "The saved Unipile address isn't valid");
    if (!UNIPILE_ACCOUNT_ID.test(access.accountId)) return fail("not_connected", "The saved account id isn't valid");
    const origin = `https://${host}`;

    const postId = linkedinPostId(asset.url);
    if (!postId) return fail("not_found", "Couldn't find a LinkedIn post id in the link");

    let response: Response;
    try {
      response = await ctx.fetch(`${origin}/api/v1/posts/${encodeURIComponent(postId)}?account_id=${encodeURIComponent(access.accountId)}`, {
        headers: { "X-API-KEY": access.apiKey, Accept: "application/json" },
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      return fail("fetch_failed", error instanceof Error ? error.name : "network error");
    }

    // Detail strings carry the status and never the body or the key.
    if (response.status === 401) return fail("not_connected", "Unipile refused the key or the account is disconnected");
    if (response.status === 403) return fail("blocked_by_platform", "Unipile or LinkedIn refused access to this post");
    if (response.status === 404 || response.status === 410) return fail("not_found");
    if (response.status === 429) return fail("rate_limited");
    if (!response.ok) return fail("fetch_failed", `HTTP ${response.status}`);

    let post: unknown;
    try {
      post = JSON.parse(await readCapped(response));
    } catch {
      return fail("parse_failed", "Unipile's answer wasn't JSON");
    }
    if (!isRecord(post)) return fail("parse_failed", "Unipile's answer wasn't a post");
    const metrics = mapLinkedinPost(post);
    if (Object.keys(metrics).length === 0) return fail("parse_failed", "The post had none of the counters we read");
    return { ok: true, captured_at: ctx.now().toISOString(), metrics };
  },
};
