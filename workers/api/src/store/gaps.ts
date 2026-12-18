import type { TenantDb } from "../db/index.ts";
import { fromJson } from "../db/index.ts";
import { assetSummaries, type AssetSummary } from "./assets.ts";
import { memberSummaries, notContactedSince, type MemberSummary } from "./audience.ts";
import { gapQuery } from "./schema.ts";
import { listWorks, type WorkSummary } from "./works.ts";

const DAY_MS = 86_400_000;

export interface Gaps {
  missing_platform?: WorkSummary[];
  missing_derivative?: (AssetSummary & { missing_derivatives: string[] })[];
  not_reposted?: (AssetSummary & { last_out_at: string; days_since_out: number })[];
  not_contacted?: MemberSummary[];
}

/**
 * What's worth sweating: works missing from a platform their show is usually on, source assets missing a
 * derivative (a short, a carousel), top decile work that nothing new has gone out for lately, and people who
 * can amplify but haven't been contacted lately. Each list is best first.
 */
export async function listGaps(db: TenantDb, input: unknown = {}, today = new Date()): Promise<Gaps> {
  const q = gapQuery.parse(input);
  const wanted = new Set(q.types);
  const gaps: Gaps = {};

  const tasks: Promise<void>[] = [];
  if (wanted.has("missing_platform")) {
    tasks.push(
      listWorks(db, { limit: 200 }).then(({ works }) => {
        gaps.missing_platform = works.filter((w) => w.missing_platforms.length > 0).slice(0, q.limit);
      }),
    );
  }
  if (wanted.has("missing_derivative")) {
    tasks.push(
      (async () => {
        const assets = await assetSummaries(
          db,
          "a.parent_id IS NULL AND json_array_length(a.missing_derivatives) > 0",
          [q.limit],
          "ORDER BY COALESCE(a.top_decile, 0) DESC, COALESCE(a.rank_percentile, 0) DESC, a.published_at DESC LIMIT ?2",
        );
        const missing = await db.all<{ id: string; missing_derivatives: string }>(
          "SELECT id, missing_derivatives FROM assets WHERE tenant_id = ?1 AND id IN (SELECT value FROM json_each(?2))",
          JSON.stringify(assets.map((a) => a.id)),
        );
        const byId = new Map(missing.map((m) => [m.id, fromJson<string[]>(m.missing_derivatives)]));
        gaps.missing_derivative = assets.map((a) => ({ ...a, missing_derivatives: byId.get(a.id) ?? [] }));
      })(),
    );
  }
  if (wanted.has("not_reposted")) {
    tasks.push(notReposted(db, q.repost_days, q.limit, today).then((list) => void (gaps.not_reposted = list)));
  }
  if (wanted.has("not_contacted")) {
    tasks.push(
      memberSummaries(
        db,
        `m.can_amplify = 1 AND m.consent != 'opted_out'
         AND (m.last_contacted_at IS NULL OR unixepoch(m.last_contacted_at) < unixepoch(?2))`,
        [notContactedSince(q.contact_days, today), q.limit],
        "ORDER BY m.last_contacted_at IS NOT NULL, m.last_contacted_at, m.name COLLATE NOCASE LIMIT ?3",
        today,
      ).then((list) => void (gaps.not_contacted = list)),
    );
  }
  await Promise.all(tasks);
  return gaps;
}

/** Top decile assets, one per work, where the newest copy or derivative went out more than `days` ago. */
async function notReposted(db: TenantDb, days: number, limit: number, today: Date): Promise<NonNullable<Gaps["not_reposted"]>> {
  const cutoff = new Date(today.getTime() - days * DAY_MS).toISOString();
  const rows = await db.all<{ id: string; last_out_at: string }>(
    `WITH top AS (
       SELECT a.id, a.work_id, a.rank_percentile,
              (SELECT max(b.published_at) FROM assets b
               WHERE b.tenant_id = ?1 AND (b.id = a.id OR (a.work_id IS NOT NULL AND b.work_id = a.work_id) OR b.parent_id = a.id)) AS last_out_at
       FROM assets a WHERE a.tenant_id = ?1 AND a.top_decile = 1
     ), ranked AS (
       SELECT *, row_number() OVER (PARTITION BY COALESCE(work_id, id) ORDER BY rank_percentile DESC, id) AS n FROM top
     )
     SELECT id, last_out_at FROM ranked
     WHERE n = 1 AND unixepoch(last_out_at) < unixepoch(?2)
     ORDER BY rank_percentile DESC, last_out_at
     LIMIT ?3`,
    cutoff,
    limit,
  );
  const lastOut = new Map(rows.map((r) => [r.id, r.last_out_at]));
  const assets = await assetSummaries(db, "a.id IN (SELECT value FROM json_each(?2))", [JSON.stringify(rows.map((r) => r.id))], "");
  const byId = new Map(assets.map((a) => [a.id, a]));
  return rows.flatMap((r) => {
    const asset = byId.get(r.id);
    if (!asset) return [];
    const last = lastOut.get(r.id)!;
    return [{ ...asset, last_out_at: last, days_since_out: Math.floor((today.getTime() - Date.parse(last)) / DAY_MS) }];
  });
}
