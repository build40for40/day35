import type { MetricSource, Platform, SourceResult } from "../types.ts";

const notBuilt = async (): Promise<SourceResult> => ({ ok: false, reason: "not_implemented" });

/*
 * Documented stubs. They are listed (GET /analytics/sources, the "connect a source" message) but `implemented: false`
 * keeps the collector from calling them. To build one: fill in `fetch`, read its credential from a Worker secret, set
 * `implemented: true`, and it is picked up with no other change. Priorities are in docs/analytics.md.
 */

/** YouTube Data API v3 (public statistics with an API key) plus YouTube Analytics API (the owner's private numbers, with their OAuth). */
export const youtubeApi: MetricSource = {
  id: "youtube-api",
  label: "YouTube API",
  priority: 90,
  covers: ["youtube"] satisfies Platform[],
  implemented: false,
  unlocks: ["exact views, likes and comment counts", "watch_time_sec", "avg_completion", "new_followers"],
  fetch: notBuilt,
};

/** LinkedIn's official APIs, for a page the user administers and has authorised. */
export const linkedinApi: MetricSource = {
  id: "linkedin-api",
  label: "LinkedIn API",
  priority: 90,
  covers: ["linkedin"] satisfies Platform[],
  implemented: false,
  unlocks: ["views (impressions)", "link_clicks", "shares", "new_followers"],
  fetch: notBuilt,
};

/**
 * Unipile: reaches LinkedIn (and other inboxes) through the user's own session. Cheaper to get going than the official API,
 * but LinkedIn can restrict an account connected this way, so connecting is the user's decision.
 */
export const unipile: MetricSource = {
  id: "unipile",
  label: "Unipile",
  priority: 80,
  covers: ["linkedin"] satisfies Platform[],
  implemented: false,
  unlocks: ["views (impressions)", "likes, comments and shares for private or login-walled posts", "who reacted (engagements)"],
  fetch: notBuilt,
};
