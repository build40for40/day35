import type { TenantDb } from "../db/index.ts";

/**
 * `rank_percentile` is the asset's percent rank by views within its show and kind, 0 for the fewest and
 * 100 for the most, and `top_decile` is a percentile of 90 or more. An asset with no views has neither.
 */
export async function recomputeRanks(db: TenantDb): Promise<void> {
  await db.batch([
    db.prepare(
      `UPDATE assets SET rank_percentile = NULL, top_decile = NULL
       WHERE tenant_id = ?1 AND views IS NULL AND (rank_percentile IS NOT NULL OR top_decile IS NOT NULL)`,
    ),
    db.prepare(
      `UPDATE assets SET rank_percentile = ranked.pct, top_decile = ranked.pct >= 90
       FROM (
         SELECT id, round(percent_rank() OVER (PARTITION BY show, kind ORDER BY views) * 100, 2) AS pct
         FROM assets WHERE tenant_id = ?1 AND views IS NOT NULL
       ) AS ranked
       WHERE assets.tenant_id = ?1 AND assets.id = ranked.id
         AND (assets.rank_percentile IS NOT ranked.pct OR assets.top_decile IS NOT (ranked.pct >= 90))`,
    ),
  ]);
}
