import { METRIC_KEYS, type MetricKey } from "./metrics.ts";
import type { Kind } from "./types.ts";

/**
 * The headline numbers per kind of asset: the two shown on the list. The only place this mapping lives.
 * Keep it in step with the table in docs/analytics.md.
 */
export const HEADLINE: Record<Kind, readonly [MetricKey, MetricKey]> = {
  episode: ["views", "avg_completion"],
  short: ["views", "avg_completion"],
  highlight_video: ["views", "avg_completion"],
  carousel: ["views", "likes"],
  pdf: ["views", "link_clicks"],
  email_digest: ["email_open_rate", "email_click_rate"],
  post: ["views", "likes"],
  other: ["views", "likes"],
};

export function headlineFor(kind: string): readonly [MetricKey, MetricKey] {
  return HEADLINE[kind as Kind] ?? HEADLINE.other;
}

/** Everything that is not a headline number for this kind. */
export function otherMetricKeys(kind: string): MetricKey[] {
  const headline = headlineFor(kind);
  return METRIC_KEYS.filter((key) => !headline.includes(key));
}
