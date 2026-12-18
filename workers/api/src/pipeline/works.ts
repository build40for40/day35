import { clipOrder, decideMatch, judgeMatch, kindFamily, matchCandidates, type MatchAsset, type MatchScores } from "@day35/enrich";
import { textHash } from "@day35/chunker";
import { toJson, type AssetRow, type TenantDb, type WorkMatchRow } from "../db/index.ts";
import { optional, skipped, type PipelineServices } from "./services.ts";

const MAX_CANDIDATES = 20;

interface Candidate extends MatchAsset {
  work_id: string;
  parent_id: string | null;
}

interface Judged {
  candidate: Candidate;
  linked: boolean;
  clip: boolean;
  /** Orders linked candidates: the best `same_content` wins. */
  strength: number;
}

/**
 * Vector ids live in one index for every tenant, so a work id hashes the tenant with the asset that
 * started it. Rerunning gives the same id, and two tenants never share one.
 */
export async function workIdFor(tenantId: string, assetId: string): Promise<string> {
  return `w_${(await textHash(`${tenantId}\u0000${assetId}`)).slice(0, 16)}`;
}

/**
 * Puts the asset in a work: the work of the best candidate it's linked to, or its own. Sets
 * `parent_work_id` for clips both ways. Returns the work and the one the asset left, if any.
 */
export async function groupAsset(
  db: TenantDb,
  services: PipelineServices,
  asset: AssetRow,
): Promise<{ workId: string; leftWorkId: string | null }> {
  const others = await db.all<Candidate>(
    `SELECT id, kind, platform, title, published_at, show, episode_number, guest, substr(text, 1, 1000) AS text, work_id, parent_id
     FROM assets
     WHERE tenant_id = ?1 AND id != ?2 AND work_id IS NOT NULL
       AND (abs(julianday(published_at) - julianday(?3)) <= 14 OR (show = ?4 AND episode_number = ?5))
     ORDER BY abs(julianday(published_at) - julianday(?3)), id
     LIMIT 100`,
    asset.id,
    asset.published_at,
    asset.show,
    asset.episode_number,
  );
  const candidates = matchCandidates(asset, others).slice(0, MAX_CANDIDATES);
  const judged = await judgeAll(db, services, asset, candidates);

  const best = judged.filter((j) => j.linked).sort((a, b) => b.strength - a.strength)[0];
  const workId = best?.candidate.work_id ?? (await workIdFor(db.tenantId, asset.id));

  let parentWorkId: string | null = null;
  const childWorkIds: string[] = [];
  for (const { candidate, clip } of judged) {
    if (!clip) continue;
    if (clipOrder<MatchAsset>(asset, candidate).clip.id === asset.id) parentWorkId = candidate.work_id;
    else childWorkIds.push(candidate.work_id);
  }
  if (asset.parent_id) {
    const parent = await db.first<{ work_id: string | null }>("SELECT work_id FROM assets WHERE tenant_id = ?1 AND id = ?2", asset.parent_id);
    if (parent?.work_id) parentWorkId = parent.work_id;
  }
  const children = await db.all<{ work_id: string }>(
    "SELECT DISTINCT work_id FROM assets WHERE tenant_id = ?1 AND parent_id = ?2 AND work_id IS NOT NULL",
    asset.id,
  );
  childWorkIds.push(...children.map((c) => c.work_id));

  await db.batch([
    db.prepare(
      `INSERT INTO works (tenant_id, id, kind, show, episode_number, title, language, source_asset_id)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
       ON CONFLICT (tenant_id, id) DO NOTHING`,
      workId,
      asset.kind,
      asset.show,
      asset.episode_number,
      asset.title,
      asset.language,
      asset.id,
    ),
    db.prepare("UPDATE assets SET work_id = ?2 WHERE tenant_id = ?1 AND id = ?3", workId, asset.id),
    ...(parentWorkId && parentWorkId !== workId
      ? [db.prepare("UPDATE works SET parent_work_id = ?2 WHERE tenant_id = ?1 AND id = ?3", parentWorkId, workId)]
      : []),
    db.prepare(
      "UPDATE works SET parent_work_id = ?2 WHERE tenant_id = ?1 AND id IN (SELECT value FROM json_each(?3)) AND id != ?2",
      workId,
      toJson([...new Set(childWorkIds)]),
    ),
  ]);

  return { workId, leftWorkId: asset.work_id && asset.work_id !== workId ? asset.work_id : null };
}

async function judgeAll(db: TenantDb, services: PipelineServices, asset: AssetRow, candidates: Candidate[]): Promise<Judged[]> {
  const { judge, log } = services;
  if (!judge) {
    if (candidates.length > 0) skipped(log, "match", "TYPESAFE_API_KEY", { assetId: asset.id });
    return candidates.map((candidate) => deterministic(asset, candidate));
  }

  const human = await db.all<WorkMatchRow>(
    "SELECT * FROM work_matches WHERE tenant_id = ?1 AND decided_by = 'human' AND (asset_id = ?2 OR candidate_asset_id = ?2)",
    asset.id,
  );
  const decidedByHuman = new Map(human.map((m) => [m.asset_id === asset.id ? m.candidate_asset_id : m.asset_id, m]));

  const judged: Judged[] = [];
  const writes: D1PreparedStatement[] = [
    db.prepare(
      `DELETE FROM work_matches WHERE tenant_id = ?1 AND asset_id = ?2 AND decided_by = 'code'
       AND candidate_asset_id NOT IN (SELECT value FROM json_each(?3))`,
      asset.id,
      toJson(candidates.map((c) => c.id)),
    ),
  ];
  for (const candidate of candidates) {
    const settled = decidedByHuman.get(candidate.id);
    if (settled) {
      judged.push(fromScores(candidate, settled, settled.decision));
      continue;
    }
    const scores = await optional(log, "match", () => judgeMatch(judge, asset, candidate), null, { assetId: asset.id });
    if (!scores) {
      judged.push(deterministic(asset, candidate));
      continue;
    }
    const { decision } = decideMatch(scores);
    judged.push(fromScores(candidate, scores, decision));
    writes.push(
      db.prepare(
        `INSERT INTO work_matches (tenant_id, asset_id, candidate_asset_id, same_content, same_guest, clip_of, decision, decided_by)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'code')
         ON CONFLICT (tenant_id, asset_id, candidate_asset_id) DO UPDATE SET
           same_content = excluded.same_content, same_guest = excluded.same_guest, clip_of = excluded.clip_of,
           decision = excluded.decision, created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE work_matches.decided_by = 'code'`,
        asset.id,
        candidate.id,
        scores.same_content,
        scores.same_guest,
        scores.clip_of,
        decision,
      ),
    );
  }
  await db.batch(writes);
  return judged;
}

function fromScores(candidate: Candidate, scores: MatchScores, decision: WorkMatchRow["decision"]): Judged {
  return {
    candidate,
    linked: decision === "linked",
    clip: decideMatch(scores).clip && decision === "separate",
    strength: scores.same_content,
  };
}

/** Without TypeSafe: one work for source assets of the same show, episode number and kind family. Derivatives keep their own. */
export function deterministic(asset: Pick<AssetRow, "kind" | "show" | "episode_number" | "parent_id">, candidate: Candidate): Judged {
  const linked =
    asset.parent_id === null &&
    candidate.parent_id === null &&
    asset.show !== null &&
    asset.episode_number !== null &&
    candidate.show === asset.show &&
    candidate.episode_number === asset.episode_number &&
    kindFamily(candidate.kind) === kindFamily(asset.kind);
  return { candidate, linked, clip: false, strength: linked ? 1 : 0 };
}
