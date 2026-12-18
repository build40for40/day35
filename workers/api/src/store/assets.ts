import { fromJson, now, toJson, type SqlValue, type TenantDb } from "../db/index.ts";
import type { AssetMentionRow, AssetMomentRow, AssetRow, MetricSnapshotRow, WorkRow } from "../db/rows.ts";
import { assetFilters, StoreError, tagUpdate, type AssetFilters } from "./schema.ts";

const REVIEW_BELOW = 0.7;
export interface AssetSummary {
  id: string;
  work_id: string | null;
  title: string;
  kind: string;
  show: string | null;
  episode_number: number | null;
  platform: string;
  url: string;
  language: string;
  published_at: string;
  parent_id: string | null;
  guest: string | null;
  timeliness: string;
  tagged_by: "human" | "agent";
  tag_confidence: number;
  needs_review: boolean;
  top_decile: boolean | null;
  rank_percentile: number | null;
  views: number | null;
  topics: string[];
}

const SUMMARY_COLUMNS = `a.id, a.work_id, a.title, a.kind, a.show, a.episode_number, a.platform, a.url, a.language, a.published_at,
  a.parent_id, a.guest, a.timeliness, a.tagged_by, a.tag_confidence, a.needs_review, a.top_decile, a.rank_percentile, a.views,
  (SELECT json_group_array(t.topic_id) FROM asset_topics t WHERE t.tenant_id = ?1 AND t.asset_id = a.id) AS topics`;

type SummaryRow = Omit<AssetSummary, "needs_review" | "top_decile" | "topics"> & { needs_review: 0 | 1; top_decile: 0 | 1 | null; topics: string };

export const toSummary = ({ needs_review, top_decile, topics, ...row }: SummaryRow): AssetSummary => ({
  ...row,
  needs_review: needs_review === 1,
  top_decile: top_decile === null ? null : top_decile === 1,
  topics: fromJson<string[]>(topics),
});

export function assetSummaries(db: TenantDb, where: string, params: SqlValue[], tail = "ORDER BY a.published_at DESC"): Promise<AssetSummary[]> {
  return db
    .all<SummaryRow>(`SELECT ${SUMMARY_COLUMNS} FROM assets a WHERE a.tenant_id = ?1 AND (${where}) ${tail}`, ...params)
    .then((rows) => rows.map(toSummary));
}

export async function listAssets(db: TenantDb, input: unknown): Promise<{ assets: AssetSummary[] }> {
  const f: AssetFilters = assetFilters.parse(input);
  const params: SqlValue[] = [];
  const p = (value: SqlValue) => `?${params.push(value) + 1}`;
  const clauses = ["1 = 1"];
  if (f.show) clauses.push(`a.show = ${p(f.show)}`);
  if (f.kind) clauses.push(`a.kind = ${p(f.kind)}`);
  if (f.platform) clauses.push(`a.platform = ${p(f.platform)}`);
  if (f.language) clauses.push(`a.language = ${p(f.language)}`);
  if (f.work_id) clauses.push(`a.work_id = ${p(f.work_id)}`);
  if (f.needs_review !== undefined) clauses.push(`a.needs_review = ${p(f.needs_review)}`);
  if (f.top_decile !== undefined) clauses.push(f.top_decile ? "a.top_decile = 1" : "COALESCE(a.top_decile, 0) = 0");
  if (f.published_after) clauses.push(`unixepoch(a.published_at) >= unixepoch(${p(f.published_after)})`);
  if (f.published_before) clauses.push(`unixepoch(a.published_at) < unixepoch(${p(f.published_before)})`);
  if (f.topic) clauses.push(`EXISTS (SELECT 1 FROM asset_topics t WHERE t.tenant_id = ?1 AND t.asset_id = a.id AND t.topic_id = ${p(f.topic)})`);
  if (f.q) {
    const like = p(`%${f.q.replace(/[\\%_]/g, "\\$&")}%`);
    clauses.push(`(a.title LIKE ${like} ESCAPE '\\' OR a.guest LIKE ${like} ESCAPE '\\')`);
  }
  const tail = `ORDER BY a.published_at DESC, a.id LIMIT ${p(f.limit)} OFFSET ${p(f.offset)}`;
  return { assets: await assetSummaries(db, clauses.join(" AND "), params, tail) };
}

export interface AssetDetail extends Omit<AssetRow, "tenant_id" | "text" | "needs_review" | "top_decile" | "keywords" | "topic_suggestions" | "missing_derivatives" | "audience_segments"> {
  text_chars: number;
  needs_review: boolean;
  top_decile: boolean | null;
  keywords: string[];
  topic_suggestions: string[];
  missing_derivatives: string[];
  audience_segments: string[];
  topics: { id: string; confidence: number }[];
  moments: (Omit<AssetMomentRow, "tenant_id" | "asset_id" | "clip_worthy"> & { clip_worthy: boolean; topics: { id: string; confidence: number }[] })[];
  mentions: Omit<AssetMentionRow, "tenant_id" | "asset_id">[];
  metric_history: Omit<MetricSnapshotRow, "tenant_id" | "asset_id">[];
  tag_history: { at: string; by: string; moment_id: string | null; removed: string[]; added: string[] }[];
  work: (Pick<WorkRow, "id" | "kind" | "show" | "episode_number" | "title" | "language" | "parent_work_id"> & { platforms: AssetSummary[] }) | null;
  parent: AssetSummary | null;
  derivatives: AssetSummary[];
}

type DetailRow = AssetRow & { record_hash: string | null; content_hash: string | null };

/** One asset with its tags, moments, mentions, metric history, its work's other platforms, its parent and its derivatives. */
export async function getAsset(db: TenantDb, assetId: string): Promise<AssetDetail | null> {
  const row = await db.first<DetailRow>("SELECT * FROM assets WHERE tenant_id = ?1 AND id = ?2", assetId);
  if (!row) return null;

  const [topics, moments, momentTopics, mentions, history, tags, work, derivatives] = await Promise.all([
    db.all<{ id: string; confidence: number }>(
      "SELECT topic_id AS id, confidence FROM asset_topics WHERE tenant_id = ?1 AND asset_id = ?2 ORDER BY confidence DESC, topic_id",
      assetId,
    ),
    db.all<AssetMomentRow>("SELECT * FROM asset_moments WHERE tenant_id = ?1 AND asset_id = ?2 ORDER BY ordinal", assetId),
    db.all<{ moment_id: string; id: string; confidence: number }>(
      `SELECT mt.moment_id, mt.topic_id AS id, mt.confidence FROM moment_topics mt
       JOIN asset_moments m ON m.tenant_id = ?1 AND m.id = mt.moment_id
       WHERE mt.tenant_id = ?1 AND m.asset_id = ?2 ORDER BY mt.confidence DESC`,
      assetId,
    ),
    db.all<AssetMentionRow>("SELECT * FROM asset_mentions WHERE tenant_id = ?1 AND asset_id = ?2 ORDER BY role, name", assetId),
    db.all<MetricSnapshotRow>("SELECT * FROM metric_snapshots WHERE tenant_id = ?1 AND asset_id = ?2 ORDER BY captured_at", assetId),
    db.all<{ at: string; by: string; moment_id: string | null; removed: string; added: string }>(
      "SELECT at, by, moment_id, removed, added FROM tag_changes WHERE tenant_id = ?1 AND asset_id = ?2 ORDER BY at",
      assetId,
    ),
    row.work_id ? db.first<WorkRow>("SELECT * FROM works WHERE tenant_id = ?1 AND id = ?2", row.work_id) : null,
    assetSummaries(db, "a.parent_id = ?2", [assetId], "ORDER BY a.published_at"),
  ]);
  const [platforms, parent] = await Promise.all([
    row.work_id ? assetSummaries(db, "a.work_id = ?2", [row.work_id], "ORDER BY a.published_at, a.platform") : [],
    row.parent_id ? assetSummaries(db, "a.id = ?2", [row.parent_id]).then((r) => r[0] ?? null) : null,
  ]);

  const { tenant_id: _, text, record_hash: _r, content_hash: _c, needs_review, top_decile, keywords, topic_suggestions, missing_derivatives, audience_segments, ...rest } = row;

  return {
    ...rest,
    text_chars: text?.length ?? 0,
    needs_review: needs_review === 1,
    top_decile: top_decile === null ? null : top_decile === 1,
    keywords: fromJson(keywords),
    topic_suggestions: fromJson(topic_suggestions),
    missing_derivatives: fromJson(missing_derivatives),
    audience_segments: fromJson(audience_segments),
    topics,
    moments: moments.map(({ tenant_id: _t, asset_id: _a, clip_worthy, ...m }) => ({
      ...m,
      clip_worthy: clip_worthy === 1,
      topics: momentTopics.filter((t) => t.moment_id === m.id).map(({ id, confidence }) => ({ id, confidence })),
    })),
    mentions: mentions.map(({ tenant_id: _t, asset_id: _a, ...m }) => m),
    metric_history: history.map(({ tenant_id: _t, asset_id: _a, ...m }) => m),
    tag_history: tags.map((t) => ({ ...t, removed: fromJson<string[]>(t.removed), added: fromJson<string[]>(t.added) })),
    work: work
      ? {
          id: work.id,
          kind: work.kind,
          show: work.show,
          episode_number: work.episode_number,
          title: work.title,
          language: work.language,
          parent_work_id: work.parent_work_id,
          platforms: platforms.filter((p) => p.id !== assetId),
        }
      : null,
    parent,
    derivatives,
  };
}

/**
 * Replaces an asset's topics and records the change in `tag_changes`. A person's tags clear `needs_review`;
 * an agent's are flagged for review when any confidence is below 0.7 or there are none.
 */
export async function updateTags(db: TenantDb, assetId: string, input: unknown): Promise<AssetDetail | null> {
  const update = tagUpdate.parse(input);
  const current = await db.first<{ id: string; topics: string }>(
    `SELECT id, (SELECT json_group_array(topic_id) FROM asset_topics WHERE tenant_id = ?1 AND asset_id = ?2) AS topics
     FROM assets WHERE tenant_id = ?1 AND id = ?2`,
    assetId,
  );
  if (!current) return null;

  const ids = update.topics.map((t) => t.id);
  const known = new Set(
    (await db.all<{ id: string }>("SELECT id FROM topics WHERE tenant_id = ?1 AND status = 'active' AND id IN (SELECT value FROM json_each(?2))", toJson(ids))).map((t) => t.id),
  );
  const unknown = ids.filter((t) => !known.has(t));
  if (unknown.length > 0) throw new StoreError(400, `Unknown topic ids: ${unknown.join(", ")}. GET /topics lists the active ones`);

  const human = update.tagged_by === "human";
  const topics = update.topics.map((t) => ({ id: t.id, confidence: t.confidence ?? (human ? 1 : 0) }));
  const lowest = topics.length === 0 ? 0 : Math.min(...topics.map((t) => t.confidence));
  const needsReview = !human && (topics.length === 0 || lowest < REVIEW_BELOW);

  const before = fromJson<string[]>(current.topics);
  const removed = before.filter((t) => !ids.includes(t));
  const added = ids.filter((t) => !before.includes(t));
  const at = now();

  await db.batch([
    db.prepare("DELETE FROM asset_topics WHERE tenant_id = ?1 AND asset_id = ?2", assetId),
    ...topics.map((t) => db.prepare("INSERT INTO asset_topics (tenant_id, asset_id, topic_id, confidence) VALUES (?1, ?2, ?3, ?4)", assetId, t.id, t.confidence)),
    db.prepare(
      `UPDATE assets SET tagged_by = ?3, tag_confidence = ?4, needs_review = ?5, updated_at = ?6,
         topic_list_version = (SELECT topic_list_version FROM tenants WHERE id = ?1)
       WHERE tenant_id = ?1 AND id = ?2`,
      assetId,
      update.tagged_by,
      lowest,
      needsReview,
      at,
    ),
    ...(removed.length + added.length > 0
      ? [
          db.prepare(
            "INSERT INTO tag_changes (tenant_id, asset_id, moment_id, at, by, removed, added) VALUES (?1, ?2, NULL, ?3, ?4, ?5, ?6)",
            assetId,
            at,
            update.by ?? update.tagged_by,
            toJson(removed),
            toJson(added),
          ),
        ]
      : []),
  ]);
  return getAsset(db, assetId);
}
