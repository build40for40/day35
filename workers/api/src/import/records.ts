import {
  validateJsonl,
  validateRecord,
  type AudienceMember,
  type ContractRecord,
  type ExtractedAsset,
  type Issue,
} from "@day35/ontology";
import { now, toJson, type SqlValue, type TenantDb } from "../db/index.ts";
import { enqueue, type IngestMessage } from "./messages.ts";
import { validationOptions } from "./vocabulary.ts";

export const MAX_RECORDS = 500;
const RECORDS_PER_BATCH = 25;

type Counts = { asset: number; audience_member: number };

export interface ImportReport {
  ok: boolean;
  contractVersion: string;
  accepted: Counts;
  unchanged: Counts;
  rejected: number;
  errors: { line: number; issues: Issue[] }[];
  needsReview: string[];
  needsRetag: string[];
  enqueued: number;
}

const METRICS = [
  "views",
  "likes",
  "comments",
  "shares",
  "saves",
  "link_clicks",
  "watch_time_sec",
  "avg_completion",
  "new_followers",
  "email_open_rate",
  "email_click_rate",
] as const;

const ASSET_COLUMNS = [
  "id",
  "title",
  "kind",
  "show",
  "episode_number",
  "language",
  "platform",
  "url",
  "published_at",
  "parent_id",
  "text",
  "guest",
  "timeliness",
  "tagged_by",
  "tag_confidence",
  "needs_review",
  "topic_list_version",
  "sub_kind",
  "sub_platform",
  ...METRICS,
  "metrics_updated_at",
  "keywords",
  "topic_suggestions",
  "missing_derivatives",
  "audience_segments",
  "contract_version",
  "record_hash",
  "content_hash",
  "updated_at",
] as const;

const AUDIENCE_COMMON = [
  "id",
  "name",
  "linkedin_url",
  "segment",
  "sub_segment",
  "status",
  "role",
  "organisation",
  "city",
  "country",
  "preferred_channel",
  "last_contacted_at",
  "can_amplify",
  "consent",
  "languages",
  "relationship_to_tenant",
  "owned_channels",
  "contract_version",
] as const;

const AUDIENCE_COLUMNS = [...AUDIENCE_COMMON, "segment_fields", "record_hash", "updated_at"] as const;

/** Keys of an audience record that are neither a column nor a per-segment field. */
const AUDIENCE_NOT_SEGMENT_FIELDS = new Set<string>([...AUDIENCE_COMMON, "record_type", "topics"]);

/** Fields that change on every metrics sync without changing what the pipeline chunks, matches or embeds. */
const NOT_CONTENT = new Set<string>([...METRICS, "metrics_updated_at", "metric_snapshots", "rank_percentile", "top_decile"]);

function upsertSql(table: string, columns: readonly string[]): string {
  const placeholders = columns.map((_, i) => `?${i + 2}`).join(", ");
  const updates = columns
    .filter((c) => c !== "id")
    .map((c) => `${c} = excluded.${c}`)
    .join(", ");
  return `INSERT INTO ${table} (tenant_id, ${columns.join(", ")}) VALUES (?1, ${placeholders}) ON CONFLICT (tenant_id, id) DO UPDATE SET ${updates}`;
}

const UPSERT_ASSET = upsertSql("assets", ASSET_COLUMNS);
const UPSERT_AUDIENCE = upsertSql("audience_members", AUDIENCE_COLUMNS);

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

async function sha256(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical(value)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const omit = (record: object, keys: Set<string>) => Object.fromEntries(Object.entries(record).filter(([k]) => !keys.has(k)));

function row(columns: readonly string[], values: Record<string, unknown>): SqlValue[] {
  return columns.map((c) => {
    const value = values[c];
    return Array.isArray(value) || (value !== null && typeof value === "object") ? toJson(value) : (value as SqlValue);
  });
}

function assetStatements(db: TenantDb, asset: ExtractedAsset, hashes: { record: string; content: string }) {
  const values = { ...asset, record_hash: hashes.record, content_hash: hashes.content, updated_at: now() };
  const mentions = [
    ...(asset.guest ? [{ name: asset.guest, type: "person", role: "guest" }] : []),
    ...asset.people_mentioned.map((name) => ({ name, type: "person", role: "mentioned" })),
    ...asset.companies_mentioned.map((name) => ({ name, type: "company", role: "mentioned" })),
  ];
  const momentId = (ordinal: number) => `${asset.id}#${ordinal}`;

  return [
    db.prepare(UPSERT_ASSET, ...row(ASSET_COLUMNS, values)),

    db.prepare("DELETE FROM asset_topics WHERE tenant_id = ?1 AND asset_id = ?2", asset.id),
    ...asset.topics.map((t) =>
      db.prepare("INSERT INTO asset_topics (tenant_id, asset_id, topic_id, confidence) VALUES (?1, ?2, ?3, ?4)", asset.id, t.topic, t.confidence),
    ),

    db.prepare("DELETE FROM asset_moments WHERE tenant_id = ?1 AND asset_id = ?2", asset.id),
    ...asset.moments.flatMap((m, ordinal) => [
      db.prepare(
        "INSERT INTO asset_moments (tenant_id, id, asset_id, ordinal, start_ms, end_ms, summary, clip_worthy) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        momentId(ordinal),
        asset.id,
        ordinal,
        m.start_ms,
        m.end_ms,
        m.summary,
        m.clip_worthy,
      ),
      ...m.topics.map((t) =>
        db.prepare("INSERT INTO moment_topics (tenant_id, moment_id, topic_id, confidence) VALUES (?1, ?2, ?3, ?4)", momentId(ordinal), t.topic, t.confidence),
      ),
    ]),

    // Mentions that stay keep the audience member the pipeline resolved them to.
    db.prepare(
      `DELETE FROM asset_mentions WHERE tenant_id = ?1 AND asset_id = ?2
       AND type || char(31) || role || char(31) || name NOT IN (SELECT value FROM json_each(?3))`,
      asset.id,
      toJson(mentions.map((m) => [m.type, m.role, m.name].join("\u001f"))),
    ),
    ...mentions.map((m) =>
      db.prepare(
        "INSERT INTO asset_mentions (tenant_id, asset_id, name, type, role) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT DO NOTHING",
        asset.id,
        m.name,
        m.type,
        m.role,
      ),
    ),

    ...asset.metric_snapshots.map((s) =>
      db.prepare(
        `INSERT INTO metric_snapshots (tenant_id, asset_id, captured_at, ${METRICS.join(", ")})
         VALUES (?1, ?2, ?3, ${METRICS.map((_, i) => `?${i + 4}`).join(", ")}) ON CONFLICT DO NOTHING`,
        asset.id,
        s.captured_at,
        ...METRICS.map((key) => s[key] ?? null),
      ),
    ),
  ];
}

function audienceStatements(db: TenantDb, member: AudienceMember, recordHash: string) {
  const values = {
    ...member,
    segment_fields: omit(member, AUDIENCE_NOT_SEGMENT_FIELDS),
    record_hash: recordHash,
    updated_at: now(),
  };
  return [
    db.prepare(UPSERT_AUDIENCE, ...row(AUDIENCE_COLUMNS, values)),
    db.prepare("DELETE FROM audience_topics WHERE tenant_id = ?1 AND audience_member_id = ?2 AND source = 'declared'", member.id),
    ...member.topics.map((topic) =>
      db.prepare(
        "INSERT INTO audience_topics (tenant_id, audience_member_id, topic_id, source, weight) VALUES (?1, ?2, ?3, 'declared', 1) ON CONFLICT DO NOTHING",
        member.id,
        topic,
      ),
    ),
  ];
}

const parseLine = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
};

async function storedHashes(db: TenantDb, table: "assets" | "audience_members", ids: string[]) {
  const extra = table === "assets" ? ", content_hash" : "";
  const rows = await db.all<{ id: string; record_hash: string | null; content_hash?: string | null }>(
    `SELECT id, record_hash${extra} FROM ${table} WHERE tenant_id = ?1 AND id IN (SELECT value FROM json_each(?2))`,
    toJson(ids),
  );
  return new Map(rows.map((r) => [r.id, r]));
}

/**
 * Validates a JSON Lines body against the contract and the tenant's own lists, upserts every valid record
 * that changed, and queues the ones the pipeline needs to look at again.
 */
export async function importJsonl(db: TenantDb, queue: Queue, source: string): Promise<ImportReport> {
  const lines = source.split("\n");
  const parsed = lines.map(parseLine);

  const parentIds = parsed.flatMap((p) => {
    const parent = (p as { record_type?: unknown; parent_id?: unknown } | undefined)?.parent_id;
    return (p as { record_type?: unknown })?.record_type === "asset" && typeof parent === "string" ? [parent] : [];
  });
  const knownAssetIds = new Set((await storedHashes(db, "assets", parentIds)).keys());
  const checked = validateJsonl(source, { ...(await validationOptions(db)), knownAssetIds });

  const errors = [...checked.invalid, ...checked.crossRecord].sort((a, b) => a.line - b.line);
  const rejectedLines = new Set(errors.map((e) => e.line));
  const records: ContractRecord[] = [];
  parsed.forEach((p, index) => {
    if (lines[index]!.trim() === "" || rejectedLines.has(index + 1)) return;
    const result = validateRecord(p);
    if (result.ok) records.push(result.record);
  });

  const assets = records.filter((r): r is ExtractedAsset => r.record_type === "asset");
  const members = records.filter((r): r is AudienceMember => r.record_type === "audience_member");
  const assetIds = new Set(assets.map((a) => a.id));
  const [storedAssets, storedMembers] = await Promise.all([
    storedHashes(db, "assets", assets.map((a) => a.id)),
    storedHashes(db, "audience_members", members.map((m) => m.id)),
  ]);

  const report: ImportReport = {
    ok: errors.length === 0,
    contractVersion: checked.contractVersion,
    accepted: { asset: 0, audience_member: 0 },
    unchanged: { asset: 0, audience_member: 0 },
    rejected: errors.length,
    errors,
    needsReview: assets.filter((a) => a.needs_review).map((a) => a.id),
    needsRetag: checked.needsRetag.filter((id) => assetIds.has(id)),
    enqueued: 0,
  };

  const statements: D1PreparedStatement[][] = [];
  const messages: IngestMessage[] = [];
  const written: { table: "assets" | "audience_members"; id: string }[] = [];

  for (const asset of assets) {
    const hashes = { record: await sha256(asset), content: await sha256(omit(asset, NOT_CONTENT)) };
    const stored = storedAssets.get(asset.id);
    if (stored?.record_hash === hashes.record) {
      report.unchanged.asset += 1;
      continue;
    }
    report.accepted.asset += 1;
    statements.push(assetStatements(db, asset, hashes));
    written.push({ table: "assets", id: asset.id });
    if (stored?.content_hash !== hashes.content) messages.push({ type: "asset", tenantId: db.tenantId, assetId: asset.id });
  }

  for (const member of members) {
    const recordHash = await sha256(member);
    if (storedMembers.get(member.id)?.record_hash === recordHash) {
      report.unchanged.audience_member += 1;
      continue;
    }
    report.accepted.audience_member += 1;
    statements.push(audienceStatements(db, member, recordHash));
    written.push({ table: "audience_members", id: member.id });
    messages.push({ type: "audience", tenantId: db.tenantId, audienceMemberId: member.id });
  }

  for (let start = 0; start < statements.length; start += RECORDS_PER_BATCH) {
    await db.batch(statements.slice(start, start + RECORDS_PER_BATCH).flat());
  }

  try {
    await enqueue(queue, messages);
  } catch (error) {
    // Forget the hashes, so resending the same file queues these records instead of skipping them as unchanged.
    await db.batch(
      (["assets", "audience_members"] as const).map((table) =>
        db.prepare(
          `UPDATE ${table} SET record_hash = NULL${table === "assets" ? ", content_hash = NULL" : ""} WHERE tenant_id = ?1 AND id IN (SELECT value FROM json_each(?2))`,
          toJson(written.filter((w) => w.table === table).map((w) => w.id)),
        ),
      ),
    );
    throw error;
  }
  report.enqueued = messages.length;
  return report;
}

export async function deleteAsset(db: TenantDb, queue: Queue, assetId: string): Promise<boolean> {
  const result = await db.run("DELETE FROM assets WHERE tenant_id = ?1 AND id = ?2", assetId);
  if (result.meta.changes === 0) return false;
  await enqueue(queue, [{ type: "delete", tenantId: db.tenantId, assetId }]);
  return true;
}

export async function deleteAudienceMember(db: TenantDb, queue: Queue, audienceMemberId: string): Promise<boolean> {
  const [, deleted] = await db.batch([
    db.prepare("UPDATE asset_mentions SET audience_member_id = NULL WHERE tenant_id = ?1 AND audience_member_id = ?2", audienceMemberId),
    db.prepare("DELETE FROM audience_members WHERE tenant_id = ?1 AND id = ?2", audienceMemberId),
  ]);
  if (deleted!.meta.changes === 0) return false;
  await enqueue(queue, [{ type: "delete", tenantId: db.tenantId, audienceMemberId }]);
  return true;
}
