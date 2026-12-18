import { kind, platform } from "@day35/ontology";
import { z } from "zod";
import type { SqlValue, TenantDb } from "../db/index.ts";
import { StoreError } from "../store/schema.ts";
import { headlineFor, otherMetricKeys } from "./headline.ts";
import { METRIC_INFO, METRIC_KEYS, type MetricKey, type MetricUnit } from "./metrics.ts";
import { REASON_TEXT } from "./reasons.ts";
import { defaultRegistry, type SourceRegistry } from "./registry.ts";
import type { NotAvailableReason } from "./types.ts";

const id = z.string().trim().min(1).max(200);
const flag = z.union([z.boolean(), z.enum(["true", "false", "1", "0"]).transform((s) => s === "true" || s === "1")]);
/** The most assets one list call looks at. A tenant with more is told to filter. */
const MAX_ASSETS = 2000;

export const analyticsQuery = z.strictObject({
  show: id.optional(),
  kind: kind.optional(),
  platform: platform.optional(),
  has_metrics: flag.optional().describe("true: only assets with any number. false: only assets with none"),
  sort: z.enum([...METRIC_KEYS, "change", "published_at"]).default("published_at").describe("A metric's latest value, `change` (percent since the previous snapshot) or `published_at`"),
  metric: z.enum(METRIC_KEYS).optional().describe("Which metric `change` looks at. Default: each asset's own sparkline metric"),
  order: z.enum(["asc", "desc"]).default("desc"),
  points: z.coerce.number().int().min(2).max(60).default(12).describe("Sparkline points per asset"),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
});
export type AnalyticsQuery = z.input<typeof analyticsQuery>;

export interface Change {
  delta: number;
  /** Percent, one decimal. Null when the earlier number was 0. */
  pct: number | null;
  since: string;
}

export interface HeadlineMetric {
  metric: MetricKey;
  label: string;
  unit: MetricUnit;
  /** Null means not known, never zero. */
  value: number | null;
  change: Change | null;
}

/** ok: we have numbers and the last look worked. stale: we have numbers but the last look failed. unavailable: no numbers and the last look failed. waiting: never looked yet and no numbers. */
export type AnalyticsState = "ok" | "stale" | "unavailable" | "waiting";

export interface AssetAnalytics {
  id: string;
  title: string;
  kind: string;
  show: string | null;
  platform: string;
  url: string;
  published_at: string;
  headline: HeadlineMetric[];
  other_metrics: Partial<Record<MetricKey, number>>;
  metrics_updated_at: string | null;
  /** 'public-page', 'youtube-api,public-page', 'import', or null when there are no numbers. */
  source: string | null;
  series: { metric: MetricKey; points: { t: string; v: number }[] };
  rank_percentile: number | null;
  top_decile: boolean | null;
  status: {
    state: AnalyticsState;
    reason: NotAvailableReason | null;
    reason_text: string | null;
    detail: string | null;
    last_checked_at: string | null;
    last_success_at: string | null;
  };
}

type Row = {
  id: string;
  title: string;
  kind: string;
  show: string | null;
  platform: string;
  url: string;
  published_at: string;
  metrics_updated_at: string | null;
  metrics_source: string | null;
  rank_percentile: number | null;
  top_decile: 0 | 1 | null;
  s_outcome: "updated" | "unchanged" | "not_available" | "error" | null;
  s_reason: NotAvailableReason | null;
  s_detail: string | null;
  s_attempted_at: string | null;
  s_last_success_at: string | null;
} & Record<MetricKey, number | null>;

type Snapshot = { asset_id: string; captured_at: string; source: string | null } & Record<MetricKey, number | null>;

const COLUMNS = `a.id, a.title, a.kind, a.show, a.platform, a.url, a.published_at, a.metrics_updated_at, a.metrics_source, a.rank_percentile, a.top_decile,
  ${METRIC_KEYS.map((k) => `a.${k}`).join(", ")},
  s.outcome AS s_outcome, s.reason AS s_reason, s.detail AS s_detail, s.attempted_at AS s_attempted_at, s.last_success_at AS s_last_success_at`;

const round1 = (n: number) => Math.round(n * 10) / 10;

function pointsOf(history: Snapshot[], metric: MetricKey): { t: string; v: number }[] {
  return history.flatMap((s) => (s[metric] === null || s[metric] === undefined ? [] : [{ t: s.captured_at, v: s[metric] as number }]));
}

/** Last point against the one before it. Needs two snapshots that measured the metric. */
function changeOf(points: { t: string; v: number }[]): Change | null {
  if (points.length < 2) return null;
  const last = points[points.length - 1]!;
  const prev = points[points.length - 2]!;
  return { delta: last.v - prev.v, pct: prev.v === 0 ? null : round1(((last.v - prev.v) / prev.v) * 100), since: prev.t };
}

function build(row: Row, history: Snapshot[], points: number): AssetAnalytics {
  const headlineKeys = headlineFor(row.kind);
  const headline = headlineKeys.map((metric): HeadlineMetric => ({
    metric,
    label: METRIC_INFO[metric].label,
    unit: METRIC_INFO[metric].unit,
    value: row[metric],
    change: changeOf(pointsOf(history, metric)),
  }));
  const other: Partial<Record<MetricKey, number>> = {};
  for (const key of otherMetricKeys(row.kind)) if (row[key] !== null) other[key] = row[key] as number;
  const hasNumbers = METRIC_KEYS.some((k) => row[k] !== null);

  const sparkMetric = headlineKeys.find((k) => pointsOf(history, k).length > 0) ?? headlineKeys[0];
  const failed = row.s_outcome === "not_available" || row.s_outcome === "error";
  const state: AnalyticsState = failed ? (hasNumbers ? "stale" : "unavailable") : hasNumbers ? "ok" : row.s_outcome ? "ok" : "waiting";

  return {
    id: row.id,
    title: row.title,
    kind: row.kind,
    show: row.show,
    platform: row.platform,
    url: row.url,
    published_at: row.published_at,
    headline,
    other_metrics: other,
    metrics_updated_at: row.metrics_updated_at,
    source: row.metrics_source ?? (row.metrics_updated_at ? "import" : null),
    series: { metric: sparkMetric, points: pointsOf(history, sparkMetric).slice(-points) },
    rank_percentile: row.rank_percentile,
    top_decile: row.top_decile === null ? null : row.top_decile === 1,
    status: {
      state,
      reason: failed ? row.s_reason : null,
      reason_text: failed && row.s_reason ? REASON_TEXT[row.s_reason] : null,
      detail: failed ? row.s_detail : null,
      last_checked_at: row.s_attempted_at,
      last_success_at: row.s_last_success_at,
    },
  };
}

function snapshotsFor(db: TenantDb, ids: string[], perAsset: number): Promise<Snapshot[]> {
  if (ids.length === 0) return Promise.resolve([]);
  return db.all<Snapshot>(
    `SELECT * FROM (
       SELECT m.*, row_number() OVER (PARTITION BY m.asset_id ORDER BY m.captured_at DESC) AS rn
       FROM metric_snapshots m WHERE m.tenant_id = ?1 AND m.asset_id IN (SELECT value FROM json_each(?2))
     ) WHERE rn <= ?3 ORDER BY asset_id, captured_at`,
    JSON.stringify(ids),
    perAsset,
  );
}

const group = (snapshots: Snapshot[]) => {
  const by = new Map<string, Snapshot[]>();
  for (const s of snapshots) (by.get(s.asset_id) ?? by.set(s.asset_id, []).get(s.asset_id)!).push(s);
  return by;
};

export interface AnalyticsList {
  assets: AssetAnalytics[];
  /** Over every asset the filters matched, not just this page. */
  totals: { assets: number; with_numbers: number; unavailable: number; waiting: number };
  limit: number;
  offset: number;
  as_of: string;
  last_run: { started_at: string; finished_at: string; trigger: string; attempted: number; updated: number; unchanged: number; not_available: number; errors: number; remaining: number } | null;
}

const nullsLast = (a: number | null, b: number | null, order: "asc" | "desc") => {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return order === "asc" ? a - b : b - a;
};

/** Every asset of the tenant with its headline numbers, a sparkline series and the change since the previous snapshot. */
export async function listAnalytics(db: TenantDb, input: unknown = {}, now = new Date()): Promise<AnalyticsList> {
  const q = analyticsQuery.parse(input);
  const params: SqlValue[] = [];
  const p = (value: SqlValue) => `?${params.push(value) + 1}`;
  const clauses = ["1 = 1"];
  if (q.show) clauses.push(`a.show = ${p(q.show)}`);
  if (q.kind) clauses.push(`a.kind = ${p(q.kind)}`);
  if (q.platform) clauses.push(`a.platform = ${p(q.platform)}`);
  if (q.has_metrics !== undefined) {
    const any = METRIC_KEYS.map((k) => `a.${k} IS NOT NULL`).join(" OR ");
    clauses.push(q.has_metrics ? `(${any})` : `NOT (${any})`);
  }

  const rows = await db.all<Row>(
    `SELECT ${COLUMNS} FROM assets a LEFT JOIN metric_status s ON s.tenant_id = a.tenant_id AND s.asset_id = a.id
     WHERE a.tenant_id = ?1 AND ${clauses.join(" AND ")} ORDER BY a.published_at DESC, a.id LIMIT ${MAX_ASSETS}`,
    ...params,
  );

  const window = Math.max(q.points, 2);
  let items: AssetAnalytics[];
  const needsHistory = q.sort === "change";
  if (needsHistory) {
    const by = group(await snapshotsFor(db, rows.map((r) => r.id), window));
    items = rows.map((r) => build(r, by.get(r.id) ?? [], q.points));
    const pct = (a: AssetAnalytics) => {
      const h = a.headline.find((m) => m.metric === (q.metric ?? a.series.metric));
      return h?.change?.pct ?? null;
    };
    items.sort((a, b) => nullsLast(pct(a), pct(b), q.order));
    items = items.slice(q.offset, q.offset + q.limit);
  } else {
    const sorted = [...rows];
    if (q.sort === "published_at") sorted.sort((a, b) => (q.order === "asc" ? 1 : -1) * (a.published_at < b.published_at ? -1 : a.published_at > b.published_at ? 1 : 0));
    else sorted.sort((a, b) => nullsLast(a[q.sort as MetricKey], b[q.sort as MetricKey], q.order));
    const page = sorted.slice(q.offset, q.offset + q.limit);
    const by = group(await snapshotsFor(db, page.map((r) => r.id), window));
    items = page.map((r) => build(r, by.get(r.id) ?? [], q.points));
  }

  // Totals over the whole match: cheap, because the rows are already here.
  const hasNumbers = (r: Row) => METRIC_KEYS.some((k) => r[k] !== null);
  const totals = {
    assets: rows.length,
    with_numbers: rows.filter(hasNumbers).length,
    unavailable: rows.filter((r) => !hasNumbers(r) && (r.s_outcome === "not_available" || r.s_outcome === "error")).length,
    waiting: rows.filter((r) => !hasNumbers(r) && r.s_outcome === null).length,
  };
  const lastRun = await db.first<NonNullable<AnalyticsList["last_run"]>>(
    "SELECT started_at, finished_at, trigger, attempted, updated, unchanged, not_available, errors, remaining FROM metric_runs WHERE tenant_id = ?1 ORDER BY started_at DESC LIMIT 1",
  );
  return { assets: items, totals, limit: q.limit, offset: q.offset, as_of: now.toISOString(), last_run: lastRun };
}

export interface AssetAnalyticsDetail extends AssetAnalytics {
  /** Every snapshot, oldest first, with only the metrics that run measured. */
  history: ({ captured_at: string; source: string | null } & Partial<Record<MetricKey, number>>)[];
}

const HISTORY_CAP = 1000;

/** One asset with its full series. Null when the tenant has no such asset. */
export async function getAssetAnalytics(db: TenantDb, assetId: string, points = 12): Promise<AssetAnalyticsDetail | null> {
  const row = await db.first<Row>(
    `SELECT ${COLUMNS} FROM assets a LEFT JOIN metric_status s ON s.tenant_id = a.tenant_id AND s.asset_id = a.id WHERE a.tenant_id = ?1 AND a.id = ?2`,
    assetId,
  );
  if (!row) return null;
  const history = await snapshotsFor(db, [assetId], HISTORY_CAP);
  return {
    ...build(row, history, Math.min(Math.max(points, 2), 60)),
    history: history.map((s) => {
      const out: AssetAnalyticsDetail["history"][number] = { captured_at: s.captured_at, source: s.source ?? "import" };
      for (const key of METRIC_KEYS) if (s[key] !== null) out[key] = s[key] as number;
      return out;
    }),
  };
}

export interface SourceInfo {
  id: string;
  label: string;
  implemented: boolean;
  priority: number;
  covers: readonly string[];
  unlocks: readonly string[];
}

/** Every source: the ones that run, and the stubs a person could connect later. */
export function listSources(registry: SourceRegistry = defaultRegistry): { sources: SourceInfo[] } {
  return { sources: registry.all().map(({ id, label, implemented, priority, covers, unlocks }) => ({ id, label, implemented, priority, covers, unlocks })) };
}

export { StoreError };
