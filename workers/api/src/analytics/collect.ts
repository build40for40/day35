import { forTenant, type SqlValue, type TenantDb } from "../db/index.ts";
import { recomputeRanks } from "../pipeline/ranks.ts";
import { METRIC_KEYS, type MetricKey, type Metrics } from "./metrics.ts";
import { mergeResults, defaultRegistry, type SourceRegistry } from "./registry.ts";
import { createRobotsGate } from "./robots.ts";
import { decryptSecret } from "./secrets.ts";
import { SETTLED_REASONS } from "./reasons.ts";
import type { AssetRef, MetricSource, NotAvailableReason, SourceContext, SourceResult, UnipileAccess } from "./types.ts";

/** How many assets one run takes per tenant. Each is at most one page request, so a run stays well inside a Worker's limits. */
export const BATCH_SIZE = 25;
/** An asset isn't tried again for this long, unless a person forces it. */
export const RECHECK_HOURS = 20;
/** Assets whose answer won't change soon (a platform that never shows numbers) are looked at again after this long. */
export const SETTLED_RECHECK_DAYS = 7;
const CONCURRENCY = 3;
const RESULT_CAP = 100;

export type Outcome = "updated" | "unchanged" | "not_available" | "error";

export interface AssetOutcome {
  asset_id: string;
  outcome: Outcome;
  reason?: NotAvailableReason;
  detail?: string;
  sources?: string[];
}

export interface RunSummary {
  run_id: string;
  trigger: "cron" | "manual";
  started_at: string;
  finished_at: string;
  attempted: number;
  updated: number;
  unchanged: number;
  not_available: number;
  errors: number;
  /** Assets still due after this run. Run again, or wait for the next Cron. */
  remaining: number;
  results: AssetOutcome[];
}

export interface CollectOptions {
  trigger: "cron" | "manual";
  registry?: SourceRegistry;
  fetch?: typeof fetch;
  now?: () => Date;
  limit?: number;
  /** Collect just this asset, due or not. */
  assetId?: string;
  /** Collect assets even if they were tried recently. */
  force?: boolean;
  /** The Worker secret that encrypts tenants' stored credentials. Without it a saved Unipile connection can't be used. */
  encryptionKey?: string;
}

type DueRow = AssetRef & Record<MetricKey, number | null>;

const settledList = [...SETTLED_REASONS].map((r) => `'${r}'`).join(", ");

/** Rounds down to the minute, so the same minute can only ever write one snapshot per asset. */
export const toMinute = (iso: string): string => `${iso.slice(0, 16)}:00.000Z`;

function dueWhere(force: boolean, assetId: string | undefined, params: SqlValue[], now: Date): string {
  if (assetId) return `a.id = ?${params.push(assetId) + 1}`;
  if (force) return "1 = 1";
  const recheck = new Date(now.getTime() - RECHECK_HOURS * 3_600_000).toISOString();
  const settled = new Date(now.getTime() - SETTLED_RECHECK_DAYS * 86_400_000).toISOString();
  const r = `?${params.push(recheck) + 1}`;
  const s = `?${params.push(settled) + 1}`;
  return `(s.attempted_at IS NULL
    OR (COALESCE(s.reason, '') IN (${settledList}) AND s.attempted_at <= ${s})
    OR (COALESCE(s.reason, '') NOT IN (${settledList}) AND s.attempted_at <= ${r}))`;
}

async function dueAssets(db: TenantDb, opts: CollectOptions, now: Date, limit: number): Promise<DueRow[]> {
  const params: SqlValue[] = [];
  const where = dueWhere(opts.force ?? false, opts.assetId, params, now);
  return db.all<DueRow>(
    `SELECT a.id, a.url, a.platform, a.kind, a.published_at, ${METRIC_KEYS.map((k) => `a.${k}`).join(", ")}
     FROM assets a LEFT JOIN metric_status s ON s.tenant_id = a.tenant_id AND s.asset_id = a.id
     WHERE a.tenant_id = ?1 AND ${where}
     ORDER BY s.attempted_at IS NOT NULL, s.attempted_at, a.id LIMIT ${limit}`,
    ...params,
  );
}

async function countDue(db: TenantDb, opts: CollectOptions, now: Date): Promise<number> {
  if (opts.assetId) return 0;
  const params: SqlValue[] = [];
  const where = dueWhere(opts.force ?? false, undefined, params, now);
  const row = await db.first<{ n: number }>(
    `SELECT count(*) AS n FROM assets a LEFT JOIN metric_status s ON s.tenant_id = a.tenant_id AND s.asset_id = a.id
     WHERE a.tenant_id = ?1 AND ${where}`,
    ...params,
  );
  return row?.n ?? 0;
}

/** The tenant's Unipile connection with its key decrypted, or all nulls when there is none or it can't be read. */
async function loadUnipileAccess(db: TenantDb, encryptionKey: string | undefined): Promise<UnipileAccess> {
  const none: UnipileAccess = { dsn: null, apiKey: null, accountId: null };
  const row = await db.first<{ dsn_host: string; account_id: string; api_key_enc: string }>("SELECT dsn_host, account_id, api_key_enc FROM unipile_connections WHERE tenant_id = ?1");
  if (!row || !encryptionKey) return none;
  const apiKey = await decryptSecret(row.api_key_enc, encryptionKey, db.tenantId);
  return apiKey ? { dsn: row.dsn_host, apiKey, accountId: row.account_id } : none;
}

async function callSource(source: MetricSource, asset: AssetRef, ctx: SourceContext): Promise<SourceResult> {
  try {
    return await source.fetch(asset, ctx);
  } catch (error) {
    return { ok: false, reason: "fetch_failed", detail: `${source.id} threw: ${error instanceof Error ? error.message.slice(0, 120) : "unknown"}` };
  }
}

const statusStatement = (db: TenantDb, assetId: string, outcome: Outcome, attemptedAt: string, reason?: string, detail?: string) =>
  db.prepare(
    `INSERT INTO metric_status (tenant_id, asset_id, outcome, reason, detail, attempted_at, last_success_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
     ON CONFLICT (tenant_id, asset_id) DO UPDATE SET outcome = excluded.outcome, reason = excluded.reason, detail = excluded.detail,
       attempted_at = excluded.attempted_at, last_success_at = COALESCE(excluded.last_success_at, metric_status.last_success_at)`,
    assetId,
    outcome,
    reason ?? null,
    detail ?? null,
    attemptedAt,
    outcome === "updated" || outcome === "unchanged" ? attemptedAt : null,
  );

async function collectOne(db: TenantDb, row: DueRow, registry: SourceRegistry, ctx: SourceContext): Promise<{ result: AssetOutcome; changed: boolean }> {
  const attemptedAt = ctx.now().toISOString();
  const sources = registry.forPlatform(row.platform);
  const results = await Promise.all(sources.map(async (source) => ({ source, result: await callSource(source, row, ctx) })));
  const merged = mergeResults(results);

  if (merged.sources.length === 0) {
    const miss = merged.misses[0];
    const reason = miss?.reason ?? "no_public_numbers";
    const detail = miss?.detail ?? (sources.length === 0 ? "No source covers this platform" : undefined);
    await statusStatement(db, row.id, "not_available", attemptedAt, reason, detail).run();
    return { result: { asset_id: row.id, outcome: "not_available", reason, ...(detail ? { detail } : {}) }, changed: false };
  }

  const found = merged.metrics;
  const changedKeys = METRIC_KEYS.filter((key) => found[key] !== undefined && found[key] !== row[key]);
  const capturedAt = toMinute(merged.captured_at ?? attemptedAt);
  const already =
    changedKeys.length > 0
      ? await db.first<{ n: number }>("SELECT 1 AS n FROM metric_snapshots WHERE tenant_id = ?1 AND asset_id = ?2 AND captured_at = ?3", row.id, capturedAt)
      : null;

  if (changedKeys.length === 0 || already) {
    await statusStatement(db, row.id, "unchanged", attemptedAt).run();
    return { result: { asset_id: row.id, outcome: "unchanged", sources: merged.sources }, changed: false };
  }

  const source = merged.sources.join(",");
  const value = (key: MetricKey) => (found as Metrics)[key] ?? null;
  await db.batch([
    db.prepare(
      `INSERT INTO metric_snapshots (tenant_id, asset_id, captured_at, source, ${METRIC_KEYS.join(", ")})
       VALUES (?1, ?2, ?3, ?4, ${METRIC_KEYS.map((_, i) => `?${i + 5}`).join(", ")}) ON CONFLICT DO NOTHING`,
      row.id,
      capturedAt,
      source,
      ...METRIC_KEYS.map(value),
    ),
    db.prepare(
      `UPDATE assets SET ${METRIC_KEYS.map((k, i) => `${k} = COALESCE(?${i + 3}, ${k})`).join(", ")},
         metrics_updated_at = ?${METRIC_KEYS.length + 3}, metrics_source = ?${METRIC_KEYS.length + 4}
       WHERE tenant_id = ?1 AND id = ?2`,
      row.id,
      ...METRIC_KEYS.map(value),
      capturedAt,
      source,
    ),
    statusStatement(db, row.id, "updated", attemptedAt),
  ]);
  return { result: { asset_id: row.id, outcome: "updated", sources: merged.sources }, changed: true };
}

/**
 * One collection run for one tenant: takes a batch of due assets, asks each platform's sources, and records what each
 * gave. One asset failing never stops the run. Writes a snapshot only for an asset whose numbers changed, updates the
 * asset's latest values, and recomputes ranks once at the end if anything moved.
 */
export async function collectTenant(db: TenantDb, opts: CollectOptions): Promise<RunSummary> {
  const nowFn = opts.now ?? (() => new Date());
  const fetchFn = opts.fetch ?? fetch;
  const registry = opts.registry ?? defaultRegistry;
  const started = nowFn();
  const unipile = await loadUnipileAccess(db, opts.encryptionKey);
  const ctx: SourceContext = { fetch: fetchFn, robots: createRobotsGate(fetchFn), now: nowFn, unipile };

  const rows = await dueAssets(db, opts, started, Math.min(Math.max(opts.limit ?? BATCH_SIZE, 1), 100));
  const results: AssetOutcome[] = [];
  let anyChanged = false;

  let next = 0;
  const worker = async () => {
    while (next < rows.length) {
      const row = rows[next++]!;
      try {
        const { result, changed } = await collectOne(db, row, registry, ctx);
        results.push(result);
        anyChanged ||= changed;
      } catch (error) {
        const detail = error instanceof Error ? error.message.slice(0, 160) : "unknown";
        results.push({ asset_id: row.id, outcome: "error", reason: "fetch_failed", detail });
        await statusStatement(db, row.id, "error", nowFn().toISOString(), "fetch_failed", detail).run().catch(() => undefined);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, rows.length) }, worker));

  if (anyChanged) await recomputeRanks(db);

  const count = (outcome: Outcome) => results.filter((r) => r.outcome === outcome).length;
  const summary: RunSummary = {
    run_id: crypto.randomUUID(),
    trigger: opts.trigger,
    started_at: started.toISOString(),
    finished_at: nowFn().toISOString(),
    attempted: results.length,
    updated: count("updated"),
    unchanged: count("unchanged"),
    not_available: count("not_available"),
    errors: count("error"),
    remaining: await countDue(db, opts, nowFn()),
    results: results.sort((a, b) => a.asset_id.localeCompare(b.asset_id)).slice(0, RESULT_CAP),
  };
  await db.run(
    `INSERT INTO metric_runs (tenant_id, id, trigger, started_at, finished_at, attempted, updated, unchanged, not_available, errors, remaining, results)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`,
    summary.run_id,
    summary.trigger,
    summary.started_at,
    summary.finished_at,
    summary.attempted,
    summary.updated,
    summary.unchanged,
    summary.not_available,
    summary.errors,
    summary.remaining,
    JSON.stringify(summary.results),
  );
  return summary;
}

/** The hourly Cron: every tenant gets one batch. A tenant that fails is logged and skipped. */
export async function collectAll(
  d1: D1Database,
  opts: Omit<CollectOptions, "trigger" | "assetId" | "force"> & { log?: (event: string, data: Record<string, unknown>) => void } = {},
): Promise<void> {
  const { results: tenants } = await d1.prepare("SELECT id FROM tenants ORDER BY id").all<{ id: string }>();
  for (const { id } of tenants) {
    try {
      const summary = await collectTenant(forTenant(d1, id), { ...opts, trigger: "cron" });
      opts.log?.("analytics_done", { tenantId: id, attempted: summary.attempted, updated: summary.updated, remaining: summary.remaining });
    } catch (error) {
      opts.log?.("analytics_failed", { tenantId: id, error: String(error) });
    }
  }
}

/** 15 minutes past every hour. Daily would leave a big library waiting days for its first numbers. */
export const ANALYTICS_CRON = "15 * * * *";
