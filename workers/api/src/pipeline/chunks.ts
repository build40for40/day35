import { assignMoments, chunkWork, type Chunk, type WorkInput } from "@day35/chunker";
import { tagChunkTopics } from "@day35/enrich";
import { now, toJson, type AssetMomentRow, type ChunkRow, type TenantDb, type TopicRow } from "../db/index.ts";
import { chunkVectorId } from "../search/vectors.ts";
import { optional, skipped, type PipelineServices } from "./services.ts";

export type PipelineChunkRow = ChunkRow & { tagged_at: string | null };

export interface SourceWork {
  id: string;
  input: WorkInput;
  /** The asset whose moments the chunks take, when the work has any. */
  momentAssetId: string | null;
}

/** Replaces the work's chunks with fresh ones, deleting the old vectors first so none point at changed text. */
export async function rechunk(db: TenantDb, services: PipelineServices, work: SourceWork, hash: string): Promise<void> {
  const old = await db.all<{ id: string }>("SELECT id FROM chunks WHERE tenant_id = ?1 AND work_id = ?2", work.id);
  if (old.length > 0) await services.vectors.deleteByIds(old.map((c) => chunkVectorId(c.id)));

  const chunks = chunkWork(work.input);
  await db.batch([
    db.prepare("DELETE FROM chunks WHERE tenant_id = ?1 AND work_id = ?2", work.id),
    ...chunks.map((c) =>
      db.prepare(
        `INSERT INTO chunks (tenant_id, id, work_id, ordinal, kind, text, char_start, char_end, position, timing, start_ms, end_ms, speakers)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`,
        `${work.id}#${c.ordinal}`,
        work.id,
        c.ordinal,
        c.kind,
        c.text,
        c.charStart,
        c.charEnd,
        c.position,
        c.timing,
        c.startMs,
        c.endMs,
        toJson(c.speakers),
      ),
    ),
    db.prepare("UPDATE works SET text_hash = ?2, updated_at = ?3 WHERE tenant_id = ?1 AND id = ?4", hash, now(), work.id),
  ]);
}

/**
 * Chunks inside a moment take its summary and topics. The rest get a Haiku summary and TypeSafe topics,
 * once: a chunk that already has them is left alone, so rerunning makes no calls. Any change clears
 * `embedded_at`, because the summary is in the embedded text and the top topic is on the vector.
 */
export async function enrichChunks(db: TenantDb, services: PipelineServices, work: SourceWork): Promise<void> {
  const chunks = await db.all<PipelineChunkRow>("SELECT * FROM chunks WHERE tenant_id = ?1 AND work_id = ?2 ORDER BY ordinal", work.id);
  if (chunks.length === 0) return;

  const moments = work.momentAssetId
    ? await db.all<AssetMomentRow>("SELECT * FROM asset_moments WHERE tenant_id = ?1 AND asset_id = ?2 ORDER BY ordinal", work.momentAssetId)
    : [];
  const momentTopics = await db.all<{ moment_id: string; topic_id: string; confidence: number }>(
    `SELECT moment_id, topic_id, confidence FROM moment_topics
     WHERE tenant_id = ?1 AND moment_id IN (SELECT value FROM json_each(?2)) ORDER BY moment_id, confidence DESC, topic_id`,
    toJson(moments.map((m) => m.id)),
  );
  const currentTopics = await db.all<{ chunk_id: string; topic_id: string; score: number; source: string }>(
    `SELECT chunk_id, topic_id, score, source FROM chunk_topics
     WHERE tenant_id = ?1 AND chunk_id IN (SELECT id FROM chunks WHERE tenant_id = ?1 AND work_id = ?2) ORDER BY chunk_id, topic_id`,
    work.id,
  );
  const topicKey = (rows: { topic_id: string; score: number; source?: string }[]) =>
    rows.map((r) => `${r.topic_id}:${r.score}`).sort().join(",");

  const targets = assignMoments(chunks.map(asChunk), moments);
  const writes: D1PreparedStatement[] = [];
  const stamp = now();

  chunks.forEach((chunk, index) => {
    const moment = moments.find((m) => m.id === targets[index]) ?? null;
    if (moment) {
      const topics = momentTopics.filter((t) => t.moment_id === moment.id).map((t) => ({ topic_id: t.topic_id, score: t.confidence }));
      const current = currentTopics.filter((t) => t.chunk_id === chunk.id);
      const unchanged =
        chunk.moment_id === moment.id &&
        chunk.summary_source === "moment" &&
        chunk.summary === moment.summary &&
        chunk.tagged_at !== null &&
        current.every((t) => t.source === "moment") &&
        topicKey(current) === topicKey(topics);
      if (unchanged) return;
      writes.push(
        db.prepare(
          "UPDATE chunks SET moment_id = ?2, summary = ?3, summary_source = 'moment', tagged_at = ?4, embedded_at = NULL WHERE tenant_id = ?1 AND id = ?5",
          moment.id,
          moment.summary,
          stamp,
          chunk.id,
        ),
        db.prepare("DELETE FROM chunk_topics WHERE tenant_id = ?1 AND chunk_id = ?2", chunk.id),
        ...topics.map((t) =>
          db.prepare(
            "INSERT INTO chunk_topics (tenant_id, chunk_id, topic_id, score, source) VALUES (?1, ?2, ?3, ?4, 'moment')",
            chunk.id,
            t.topic_id,
            t.score,
          ),
        ),
      );
      Object.assign(chunk, { moment_id: moment.id, summary: moment.summary, summary_source: "moment", tagged_at: stamp });
    } else if (chunk.moment_id !== null || chunk.summary_source === "moment") {
      writes.push(
        db.prepare(
          "UPDATE chunks SET moment_id = NULL, summary = NULL, summary_source = NULL, tagged_at = NULL, embedded_at = NULL WHERE tenant_id = ?1 AND id = ?2",
          chunk.id,
        ),
        db.prepare("DELETE FROM chunk_topics WHERE tenant_id = ?1 AND chunk_id = ?2", chunk.id),
      );
      Object.assign(chunk, { moment_id: null, summary: null, summary_source: null, tagged_at: null });
    }
  });
  if (writes.length > 0) await db.batch(writes);

  const uncovered = chunks.filter((c) => c.moment_id === null);
  await summarise(db, services, work, uncovered.filter((c) => c.summary === null));
  await tag(db, services, work, uncovered.filter((c) => c.tagged_at === null));
}

async function summarise(db: TenantDb, services: PipelineServices, work: SourceWork, chunks: PipelineChunkRow[]): Promise<void> {
  if (chunks.length === 0) return;
  if (!services.summarise) return skipped(services.log, "summaries", "ANTHROPIC_API_KEY", { workId: work.id });
  const call = services.summarise;
  const { title, show, guest } = work.input;
  const summaries = await optional(
    services.log,
    "summaries",
    () => call({ title, show, guest: guest ?? null }, chunks.map((c) => ({ ordinal: c.ordinal, text: c.text }))),
    new Map<number, string>(),
    { workId: work.id },
  );
  const writes = chunks.flatMap((c) => {
    const summary = summaries.get(c.ordinal);
    return summary === undefined
      ? []
      : [
          db.prepare(
            "UPDATE chunks SET summary = ?2, summary_source = 'generated', embedded_at = NULL WHERE tenant_id = ?1 AND id = ?3",
            summary,
            c.id,
          ),
        ];
  });
  if (writes.length > 0) await db.batch(writes);
}

async function tag(db: TenantDb, services: PipelineServices, work: SourceWork, chunks: PipelineChunkRow[]): Promise<void> {
  if (chunks.length === 0) return;
  if (!services.judge) return skipped(services.log, "chunk_topics", "TYPESAFE_API_KEY", { workId: work.id });
  const judge = services.judge;
  const topics = await db.all<Pick<TopicRow, "id" | "label_en" | "belongs" | "not_belongs">>(
    "SELECT id, label_en, belongs, not_belongs FROM topics WHERE tenant_id = ?1 AND status = 'active' ORDER BY id",
  );
  for (const chunk of chunks) {
    const result = await optional(services.log, "chunk_topics", () => tagChunkTopics(judge, chunk.text, topics), null, {
      chunkId: chunk.id,
    });
    if (!result) continue;
    await db.batch([
      db.prepare("DELETE FROM chunk_topics WHERE tenant_id = ?1 AND chunk_id = ?2", chunk.id),
      ...result.kept.map((t) =>
        db.prepare(
          "INSERT INTO chunk_topics (tenant_id, chunk_id, topic_id, score, source) VALUES (?1, ?2, ?3, ?4, 'typesafe')",
          chunk.id,
          t.topic_id,
          t.score,
        ),
      ),
      db.prepare("UPDATE chunks SET tagged_at = ?2, embedded_at = NULL WHERE tenant_id = ?1 AND id = ?3", now(), chunk.id),
    ]);
  }
}

function asChunk(row: PipelineChunkRow): Chunk {
  return {
    ordinal: row.ordinal,
    kind: row.kind,
    text: row.text,
    charStart: row.char_start,
    charEnd: row.char_end,
    position: row.position,
    timing: row.timing,
    startMs: row.start_ms,
    endMs: row.end_ms,
    speakers: JSON.parse(row.speakers) as string[],
  };
}
