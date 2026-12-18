import type { Platform } from "./types.ts";

/** The contract's metric fields, in the order the contract and `metric_snapshots` list them. */
export const METRIC_KEYS = [
  "views",
  "likes",
  "comments",
  "shares",
  "saves",
  "link_clicks",
  "watch_time_sec",
  "avg_completion",
  "new_followers",
  "email_open_rate",
  "email_click_rate",
] as const;

export type MetricKey = (typeof METRIC_KEYS)[number];

/** Metrics a source found. A key that is absent (or null) means "not measured", never zero. */
export type Metrics = Partial<Record<MetricKey, number | null>>;

export type MetricUnit = "count" | "rate" | "seconds";

export const METRIC_INFO: Record<MetricKey, { label: string; unit: MetricUnit }> = {
  views: { label: "Views", unit: "count" },
  likes: { label: "Likes", unit: "count" },
  comments: { label: "Comments", unit: "count" },
  shares: { label: "Shares", unit: "count" },
  saves: { label: "Saves", unit: "count" },
  link_clicks: { label: "Link clicks", unit: "count" },
  watch_time_sec: { label: "Watch time", unit: "seconds" },
  avg_completion: { label: "Avg completion", unit: "rate" },
  new_followers: { label: "New followers", unit: "count" },
  email_open_rate: { label: "Open rate", unit: "rate" },
  email_click_rate: { label: "Click rate", unit: "rate" },
};

export const isMetricKey = (value: string): value is MetricKey => (METRIC_KEYS as readonly string[]).includes(value);

/** Only numbers the contract could hold: counts are whole and non negative, rates sit between 0 and 1. */
export function validMetric(key: MetricKey, value: unknown): value is number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return false;
  return METRIC_INFO[key].unit === "rate" ? value <= 1 : Number.isInteger(value);
}

/** Keeps only the valid, non-null metrics. Anything else is dropped rather than repaired. */
export function cleanMetrics(metrics: Metrics): Metrics {
  const out: Metrics = {};
  for (const key of METRIC_KEYS) {
    const value = metrics[key];
    if (validMetric(key, value)) out[key] = value;
  }
  return out;
}

export type { Platform };
