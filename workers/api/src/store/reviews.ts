import type { TenantDb } from "../db/index.ts";
import type { WorkMatchRow } from "../db/rows.ts";
import { enqueue } from "../import/messages.ts";
import { assetSummaries, type AssetSummary } from "./assets.ts";
import { matchSettlement } from "./schema.ts";

export interface MatchReview {
  asset: AssetSummary;
  candidate: AssetSummary;
  same_content: number;
  same_guest: number;
  clip_of: number;
  decision: WorkMatchRow["decision"];
  decided_by: WorkMatchRow["decided_by"];
  created_at: string;
}

/** Pairs of assets the matcher couldn't call: maybe the same content on two platforms, maybe not. Oldest first. */
export async function listMatchReviews(db: TenantDb, limit = 50): Promise<{ reviews: MatchReview[] }> {
  const matches = await db.all<WorkMatchRow>(
    "SELECT * FROM work_matches WHERE tenant_id = ?1 AND decision = 'review' ORDER BY created_at, asset_id LIMIT ?2",
    Math.min(Math.max(limit, 1), 200),
  );
  const ids = [...new Set(matches.flatMap((m) => [m.asset_id, m.candidate_asset_id]))];
  const assets = new Map((await assetSummaries(db, "a.id IN (SELECT value FROM json_each(?2))", [JSON.stringify(ids)])).map((a) => [a.id, a]));
  return {
    reviews: matches.flatMap((m) => {
      const asset = assets.get(m.asset_id);
      const candidate = assets.get(m.candidate_asset_id);
      if (!asset || !candidate) return [];
      const { same_content, same_guest, clip_of, decision, decided_by, created_at } = m;
      return [{ asset, candidate, same_content, same_guest, clip_of, decision, decided_by, created_at }];
    }),
  };
}

/**
 * A person settles a pair. `linked` moves the asset into the candidate's work, and both go back through the
 * pipeline so the old work is tidied and the chunks follow. `separate` only records the decision.
 * Either way `decided_by` becomes `human`, which the matcher leaves alone from then on.
 */
export async function settleMatch(db: TenantDb, queue: Queue, input: unknown): Promise<MatchReview | null> {
  const s = matchSettlement.parse(input);
  const match = await db.first<WorkMatchRow & { candidate_work_id: string | null }>(
    `SELECT m.*, c.work_id AS candidate_work_id FROM work_matches m
     JOIN assets c ON c.tenant_id = ?1 AND c.id = m.candidate_asset_id
     WHERE m.tenant_id = ?1 AND m.asset_id = ?2 AND m.candidate_asset_id = ?3`,
    s.asset_id,
    s.candidate_asset_id,
  );
  if (!match) return null;

  const move = s.decision === "linked" && match.candidate_work_id !== null;
  await db.batch([
    db.prepare(
      "UPDATE work_matches SET decision = ?4, decided_by = 'human' WHERE tenant_id = ?1 AND asset_id = ?2 AND candidate_asset_id = ?3",
      s.asset_id,
      s.candidate_asset_id,
      s.decision,
    ),
    ...(move
      ? [db.prepare("UPDATE assets SET work_id = ?3 WHERE tenant_id = ?1 AND id = ?2", s.asset_id, match.candidate_work_id)]
      : []),
  ]);
  if (s.decision === "linked") {
    await enqueue(queue, [
      { type: "asset", tenantId: db.tenantId, assetId: s.asset_id },
      { type: "asset", tenantId: db.tenantId, assetId: s.candidate_asset_id },
    ]);
  }

  const [asset, candidate] = await Promise.all([
    assetSummaries(db, "a.id = ?2", [s.asset_id]).then((r) => r[0]!),
    assetSummaries(db, "a.id = ?2", [s.candidate_asset_id]).then((r) => r[0]!),
  ]);
  const { same_content, same_guest, clip_of, created_at } = match;
  return { asset, candidate, same_content, same_guest, clip_of, decision: s.decision, decided_by: "human", created_at };
}
