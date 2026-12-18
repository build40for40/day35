import { cleanMetrics, METRIC_KEYS, type Metrics } from "./metrics.ts";
import { publicPage } from "./sources/public-page.ts";
import { linkedinApi, youtubeApi } from "./sources/stubs.ts";
import { unipile } from "./sources/unipile.ts";
import type { MetricSource, NotAvailableReason, Platform, SourceResult } from "./types.ts";

export interface SourceRegistry {
  /** Every source, stubs included, highest priority first. */
  all(): readonly MetricSource[];
  /** The implemented sources that cover a platform, highest priority first. */
  forPlatform(platform: Platform): readonly MetricSource[];
}

export function createRegistry(sources: readonly MetricSource[]): SourceRegistry {
  const ordered = [...sources].sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
  return {
    all: () => ordered,
    forPlatform: (platform) => ordered.filter((s) => s.implemented && s.covers.includes(platform)),
  };
}

/** The sources in the product today. Add a source here and nothing else changes. */
export const defaultRegistry: SourceRegistry = createRegistry([publicPage, youtubeApi, linkedinApi, unipile]);

export interface Merged {
  metrics: Metrics;
  /** The sources that supplied at least one number, highest priority first. */
  sources: string[];
  captured_at: string | null;
  /** Why each source that gave nothing gave nothing. */
  misses: { source: string; reason: NotAvailableReason; detail?: string }[];
}

/**
 * Per metric, the highest priority source that reports it wins. A lower source still fills in metrics the higher one
 * doesn't report. `results` come in the order of the sources, highest priority first.
 */
export function mergeResults(results: { source: MetricSource; result: SourceResult }[]): Merged {
  const ordered = [...results].sort((a, b) => b.source.priority - a.source.priority);
  const metrics: Metrics = {};
  const used = new Set<string>();
  const misses: Merged["misses"] = [];
  let capturedAt: string | null = null;
  for (const { source, result } of ordered) {
    if (!result.ok) {
      misses.push({ source: source.id, reason: result.reason, ...(result.detail ? { detail: result.detail } : {}) });
      continue;
    }
    const clean = cleanMetrics(result.metrics);
    for (const key of METRIC_KEYS) {
      if (clean[key] === undefined || metrics[key] !== undefined) continue;
      metrics[key] = clean[key];
      used.add(source.id);
    }
    if (Object.keys(clean).length > 0 && (capturedAt === null || result.captured_at > capturedAt)) capturedAt = result.captured_at;
  }
  return { metrics, sources: ordered.map((r) => r.source.id).filter((id) => used.has(id)), captured_at: capturedAt, misses };
}
