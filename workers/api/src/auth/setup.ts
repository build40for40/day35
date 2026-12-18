import type { TenantDb } from "../db/index.ts";

/** What a tenant has so far, so the setup page can tick its steps off. */
export interface SetupStatus {
  answers: number;
  shows: number;
  topics: number;
  relationships: number;
  assets: number;
  audience_members: number;
  api_keys: number;
}

export async function setupStatus(db: TenantDb): Promise<SetupStatus> {
  const counts = await db.first<SetupStatus>(
    `SELECT
       (SELECT COUNT(*) FROM onboarding_answers WHERE tenant_id = ?1) AS answers,
       (SELECT COUNT(*) FROM shows WHERE tenant_id = ?1) AS shows,
       (SELECT COUNT(*) FROM topics WHERE tenant_id = ?1 AND status = 'active') AS topics,
       (SELECT COUNT(*) FROM relationships WHERE tenant_id = ?1) AS relationships,
       (SELECT COUNT(*) FROM assets WHERE tenant_id = ?1) AS assets,
       (SELECT COUNT(*) FROM audience_members WHERE tenant_id = ?1) AS audience_members,
       (SELECT COUNT(*) FROM api_keys WHERE tenant_id = ?1 AND revoked_at IS NULL) AS api_keys`,
  );
  return counts!;
}
