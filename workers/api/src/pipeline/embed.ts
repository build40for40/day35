import { embeddingText } from "@day35/chunker";
import { now, toJson, type TenantDb } from "../db/index.ts";
import { chunkVectorId, memberVectorId } from "../search/vectors.ts";
import { optional, skipped, type PipelineServices } from "./services.ts";
import type { VectorMetadata, VectorRecord } from "./vectors.ts";

interface PendingChunk {
  id: string;
  text: string;
  summary: string | null;
  show: string | null;
  show_label: string | null;
  title: string;
  kind: string;
  language: string;
  guest: string | null;
  timeliness: string | null;
  topic: string | null;
  first_published: string | null;
}

export type EmbedScope = { workId: string } | { limit: number };

/** Embeds chunks with `embedded_at` null, for one work or the oldest `limit` of the tenant, and upserts their vectors. */
export async function embedChunks(db: TenantDb, services: PipelineServices, scope: EmbedScope): Promise<number> {
  const byWork = "workId" in scope;
  const pending = await db.all<PendingChunk>(
    `SELECT c.id, c.text, c.summary, w.show, s.label AS show_label, w.title, w.kind, w.language,
       src.guest, src.timeliness,
       (SELECT topic_id FROM chunk_topics ct WHERE ct.tenant_id = ?1 AND ct.chunk_id = c.id ORDER BY ct.score DESC, ct.topic_id LIMIT 1) AS topic,
       (SELECT min(a.published_at) FROM assets a WHERE a.tenant_id = ?1 AND a.work_id = w.id) AS first_published
     FROM chunks c
     JOIN works w ON w.tenant_id = ?1 AND w.id = c.work_id
     LEFT JOIN shows s ON s.tenant_id = ?1 AND s.id = w.show
     LEFT JOIN assets src ON src.tenant_id = ?1 AND src.id = w.source_asset_id
     WHERE c.tenant_id = ?1 AND c.embedded_at IS NULL ${byWork ? "AND c.work_id = ?2" : ""}
     ORDER BY c.seq
     LIMIT ${byWork ? 10_000 : Math.max(1, Math.floor(scope.limit))}`,
    ...(byWork ? [scope.workId] : []),
  );
  if (pending.length === 0) return 0;
  if (!services.embed) {
    skipped(services.log, "embed_chunks", "VOYAGE_API_KEY", byWork ? { workId: scope.workId } : { count: pending.length });
    return 0;
  }
  const embed = services.embed;

  const texts = pending.map((c) => embeddingText(c, { show: c.show_label ?? c.show, title: c.title, guest: c.guest, summary: c.summary }));
  const values = await optional(services.log, "embed_chunks", () => embed(texts, "document"), null, { count: texts.length });
  if (!values) return 0;

  const vectors: VectorRecord[] = pending.map((c, i) => ({ id: chunkVectorId(c.id), values: values[i]!, metadata: chunkMetadata(c) }));
  await services.vectors.upsert(db.tenantId, vectors);
  await db.run(
    "UPDATE chunks SET embedded_at = ?2 WHERE tenant_id = ?1 AND id IN (SELECT value FROM json_each(?3))",
    now(),
    toJson(pending.map((c) => c.id)),
  );
  return pending.length;
}

/** What Search filters on. Vectorize metadata can't hold null, so a missing value is left out. */
function chunkMetadata(c: PendingChunk): VectorMetadata {
  const metadata: VectorMetadata = { type: "chunk", kind: c.kind, language: c.language };
  if (c.show) metadata.show = c.show;
  if (c.timeliness) metadata.timeliness = c.timeliness;
  if (c.topic) metadata.topic = c.topic;
  if (c.first_published) metadata.published_at = Math.floor(Date.parse(c.first_published) / 1000);
  return metadata;
}

export type MemberScope = { memberId: string } | { limit: number };

/** Embeds member cards with `card_embedded_at` null and upserts each under its `memberVectorId`. */
export async function embedMembers(db: TenantDb, services: PipelineServices, scope: MemberScope): Promise<number> {
  const one = "memberId" in scope;
  const pending = await db.all<{ id: string; card_text: string }>(
    `SELECT id, card_text FROM audience_members
     WHERE tenant_id = ?1 AND card_embedded_at IS NULL AND card_text IS NOT NULL ${one ? "AND id = ?2" : ""}
     ORDER BY seq LIMIT ${one ? 1 : Math.max(1, Math.floor(scope.limit))}`,
    ...(one ? [scope.memberId] : []),
  );
  if (pending.length === 0) return 0;
  if (!services.embed) {
    skipped(services.log, "embed_members", "VOYAGE_API_KEY", one ? { memberId: scope.memberId } : { count: pending.length });
    return 0;
  }
  const embed = services.embed;
  const values = await optional(services.log, "embed_members", () => embed(pending.map((m) => m.card_text), "document"), null, {
    count: pending.length,
  });
  if (!values) return 0;

  const ids = await Promise.all(pending.map((m) => memberVectorId(db.tenantId, m.id)));
  await services.vectors.upsert(
    db.tenantId,
    pending.map((_, i) => ({ id: ids[i]!, values: values[i]!, metadata: { type: "member" } })),
  );
  await db.batch(
    pending.map((m, i) =>
      db.prepare(
        "UPDATE audience_members SET card_embedded_at = ?2, vector_id = ?5 WHERE tenant_id = ?1 AND id = ?3 AND card_text = ?4",
        now(),
        m.id,
        m.card_text,
        ids[i]!,
      ),
    ),
  );
  return pending.length;
}
