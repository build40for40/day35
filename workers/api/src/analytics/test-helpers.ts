import type { TenantDb } from "../db/index.ts";
import { METRIC_KEYS, type MetricKey } from "./metrics.ts";
import type { MetricSource, SourceResult } from "./types.ts";

export interface FakeAsset {
  id: string;
  kind?: string;
  show?: string | null;
  platform?: string;
  url?: string;
  published_at?: string;
  title?: string;
  metrics?: Partial<Record<MetricKey, number>>;
}

/** Inserts a bare asset row, with the fields the store needs and nothing else. */
export function insertAsset(db: TenantDb, a: FakeAsset) {
  const metrics = a.metrics ?? {};
  return db
    .prepare(
      `INSERT INTO assets (tenant_id, id, title, kind, show, language, platform, url, published_at, timeliness, tagged_by, tag_confidence, contract_version,
         metrics_updated_at, ${METRIC_KEYS.join(", ")})
       VALUES (?1, ?2, ?3, ?4, ?5, 'en', ?6, ?7, ?8, 'evergreen', 'agent', 0.9, '0.4', ?9, ${METRIC_KEYS.map((_, i) => `?${i + 10}`).join(", ")})`,
      a.id,
      a.title ?? `Fake ${a.id}`,
      a.kind ?? "episode",
      a.show === undefined ? "test_show" : a.show,
      a.platform ?? "youtube",
      a.url ?? `https://www.youtube.com/watch?v=${a.id}`,
      a.published_at ?? "2026-03-01T09:00:00Z",
      Object.keys(metrics).length > 0 ? "2026-03-02T00:00:00.000Z" : null,
      ...METRIC_KEYS.map((k) => metrics[k] ?? null),
    )
    .run();
}

/** A source that answers from a table, by asset id, and counts its calls. */
export function fakeSource(id: string, priority: number, answers: Record<string, SourceResult | (() => never)>, over: Partial<MetricSource> = {}): MetricSource & { calls: string[] } {
  const calls: string[] = [];
  return {
    id,
    label: id,
    priority,
    covers: ["youtube", "linkedin", "spotify", "website", "newsletter", "other"],
    implemented: true,
    unlocks: [],
    calls,
    async fetch(asset) {
      calls.push(asset.id);
      const answer = answers[asset.id];
      if (!answer) return { ok: false, reason: "no_public_numbers" };
      return typeof answer === "function" ? answer() : answer;
    },
    ...over,
  };
}

export const hit = (metrics: Partial<Record<MetricKey, number>>, at = "2026-12-18T10:00:30.000Z"): SourceResult => ({ ok: true, captured_at: at, metrics });
