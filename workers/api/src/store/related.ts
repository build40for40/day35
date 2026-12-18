import type { TenantDb } from "../db/index.ts";
import { assetSummaries, type AssetSummary } from "./assets.ts";
import { relatedQuery, StoreError } from "./schema.ts";

/** A shared person counts for more than a shared topic: it's the stronger reason to pair two pieces. */
const PERSON_WEIGHT = 2;

export interface RelatedWork {
  /** The work id, or the asset id for an asset the pipeline hasn't grouped into a work yet. */
  id: string;
  title: string;
  shared_topics: string[];
  shared_people: string[];
  score: number;
  assets: AssetSummary[];
}

interface Seed {
  topics: string[];
  people: { name: string; memberId: string | null }[];
  exclude: string[];
}

async function seedFor(db: TenantDb, q: ReturnType<typeof relatedQuery.parse>): Promise<Seed | null> {
  if (q.audience_member_id) {
    const member = await db.first<{ name: string | null }>("SELECT name FROM audience_members WHERE tenant_id = ?1 AND id = ?2", q.audience_member_id);
    if (!member) return null;
    const topics = await db.all<{ topic_id: string }>(
      "SELECT DISTINCT topic_id FROM audience_topics WHERE tenant_id = ?1 AND audience_member_id = ?2",
      q.audience_member_id,
    );
    return { topics: topics.map((t) => t.topic_id), people: [{ name: member.name ?? "", memberId: q.audience_member_id }], exclude: [] };
  }

  const assetIds = q.work_id
    ? (await db.all<{ id: string }>("SELECT id FROM assets WHERE tenant_id = ?1 AND work_id = ?2", q.work_id)).map((a) => a.id)
    : (await db.all<{ id: string }>("SELECT id FROM assets WHERE tenant_id = ?1 AND id = ?2", q.asset_id!)).map((a) => a.id);
  if (assetIds.length === 0) return null;
  const ids = JSON.stringify(assetIds);
  const [topics, people, works] = await Promise.all([
    db.all<{ topic_id: string }>("SELECT DISTINCT topic_id FROM asset_topics WHERE tenant_id = ?1 AND asset_id IN (SELECT value FROM json_each(?2))", ids),
    db.all<{ name: string; audience_member_id: string | null }>(
      "SELECT DISTINCT name, audience_member_id FROM asset_mentions WHERE tenant_id = ?1 AND type = 'person' AND asset_id IN (SELECT value FROM json_each(?2))",
      ids,
    ),
    db.all<{ group_id: string }>("SELECT DISTINCT COALESCE(work_id, id) AS group_id FROM assets WHERE tenant_id = ?1 AND id IN (SELECT value FROM json_each(?2))", ids),
  ]);
  return {
    topics: topics.map((t) => t.topic_id),
    people: people.map((p) => ({ name: p.name, memberId: p.audience_member_id })),
    exclude: works.map((w) => w.group_id),
  };
}

/**
 * Works that share topics or people with an asset, a work or an audience member, best first. People match on
 * their resolved audience member id, or on the name when the pipeline hasn't resolved them yet.
 */
export async function related(db: TenantDb, input: unknown): Promise<{ related: RelatedWork[] }> {
  const q = relatedQuery.parse(input);
  const seed = await seedFor(db, q);
  if (!seed) throw new StoreError(404, "Nothing with that id");

  const memberIds = seed.people.flatMap((p) => (p.memberId ? [p.memberId] : []));
  const names = seed.people.filter((p) => p.name).map((p) => p.name.toLowerCase());
  const rows = await db.all<{ group_id: string; topic_id: string | null; person: string | null }>(
    `SELECT COALESCE(a.work_id, a.id) AS group_id, t.topic_id, NULL AS person
     FROM asset_topics t JOIN assets a ON a.tenant_id = ?1 AND a.id = t.asset_id
     WHERE t.tenant_id = ?1 AND t.topic_id IN (SELECT value FROM json_each(?2))
     UNION
     SELECT COALESCE(a.work_id, a.id) AS group_id, NULL AS topic_id, m.name AS person
     FROM asset_mentions m JOIN assets a ON a.tenant_id = ?1 AND a.id = m.asset_id
     WHERE m.tenant_id = ?1 AND m.type = 'person'
       AND (m.audience_member_id IN (SELECT value FROM json_each(?3)) OR lower(m.name) IN (SELECT value FROM json_each(?4)))`,
    JSON.stringify(seed.topics),
    JSON.stringify(memberIds),
    JSON.stringify(names),
  );

  const exclude = new Set(seed.exclude);
  const groups = new Map<string, { topics: Set<string>; people: Set<string> }>();
  for (const r of rows) {
    if (exclude.has(r.group_id)) continue;
    const g = groups.get(r.group_id) ?? { topics: new Set(), people: new Set() };
    if (r.topic_id) g.topics.add(r.topic_id);
    if (r.person) g.people.add(r.person);
    groups.set(r.group_id, g);
  }
  const ranked = [...groups]
    .map(([id, g]) => ({ id, shared_topics: [...g.topics].sort(), shared_people: [...g.people].sort(), score: g.topics.size + PERSON_WEIGHT * g.people.size }))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, q.limit);
  if (ranked.length === 0) return { related: [] };

  const assets = await assetSummaries(
    db,
    "COALESCE(a.work_id, a.id) IN (SELECT value FROM json_each(?2))",
    [JSON.stringify(ranked.map((r) => r.id))],
    "ORDER BY a.published_at, a.platform",
  );
  return {
    related: ranked.map((r) => {
      const own = assets.filter((a) => (a.work_id ?? a.id) === r.id);
      return { ...r, title: own[0]?.title ?? r.id, assets: own };
    }),
  };
}
