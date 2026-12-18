import { fromJson, type SqlValue, type TenantDb } from "../db/index.ts";
import type { ChunkRow, WorkRow } from "../db/rows.ts";
import type { SearchServices } from "./deps.ts";
import { fuse, ftsQuery } from "./rrf.ts";
import { contentQuery, type ContentFilters, type ContentQuery } from "./schema.ts";
import { chunkVectorId, idFromVector, type VectorFilter } from "./vectors.ts";

const CANDIDATES = 50;
const RERANK = 20;

export interface ContentResult {
  chunk_id: string;
  /** The reranker's relevance score, 0 to 1. */
  score: number;
  rrf_score: number;
  /** 1-based rank on each side before fusion, null when that side didn't find it. */
  ranks: { vector: number | null; keyword: number | null };
  kind: "header" | "passage";
  summary: string | null;
  summary_source: "moment" | "generated" | null;
  text: string;
  speakers: string[];
  moment_id: string | null;
  topics: { id: string; score: number; source: "moment" | "typesafe" }[];
  location: Location;
  work: Pick<WorkRow, "id" | "title" | "kind" | "show" | "episode_number" | "language">;
  assets: WorkAsset[];
}

export interface Location {
  timing: "exact" | "none";
  start_ms: number | null;
  end_ms: number | null;
  /** `12:30` or `1:02:03` when the timing is exact. */
  timestamp: string | null;
  /** 0 to 1 through the text, always set. */
  position: number;
  char_start: number;
  char_end: number;
  /** For an agent to quote: "at 12:30" or "about a third of the way in". */
  label: string;
}

export interface WorkAsset {
  id: string;
  platform: string;
  url: string;
  title: string;
  kind: string;
  published_at: string;
  timeliness: string;
  top_decile: boolean | null;
  rank_percentile: number | null;
}

type LoadedChunk = Pick<
  ChunkRow,
  | "id"
  | "work_id"
  | "kind"
  | "text"
  | "summary"
  | "summary_source"
  | "position"
  | "char_start"
  | "char_end"
  | "timing"
  | "start_ms"
  | "end_ms"
  | "speakers"
  | "moment_id"
> & { title: string; work_kind: string; show: string | null; episode_number: number | null; language: string };

export async function searchContent(
  db: TenantDb,
  services: SearchServices,
  input: ContentQuery,
): Promise<{ query: string; results: ContentResult[] }> {
  const { query, filters = {}, limit } = contentQuery.parse(input);

  const [vectorIds, keywordIds] = await Promise.all([
    vectorSide(db.tenantId, services, query, filters),
    keywordSide(db, query, filters),
  ]);
  const fused = fuse([vectorIds, keywordIds]);
  if (fused.length === 0) return { query, results: [] };

  // D1 is the source of truth, so filters apply again here: vector metadata only carries a chunk's top topic.
  const loaded = await loadChunks(
    db,
    fused.map((f) => f.id),
    filters,
  );
  const byId = new Map(loaded.map((c) => [c.id, c]));
  const shortlist = fused.filter((f) => byId.has(f.id)).slice(0, RERANK);
  if (shortlist.length === 0) return { query, results: [] };

  const reranked = await services.rerank(
    query,
    shortlist.map((f) => rerankText(byId.get(f.id)!)),
    Math.min(limit, shortlist.length),
  );
  const picked = reranked
    .filter((r) => shortlist[r.index])
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((r) => ({ fused: shortlist[r.index]!, chunk: byId.get(shortlist[r.index]!.id)!, score: r.score }));

  const [topics, assets] = await Promise.all([
    loadTopics(
      db,
      picked.map((p) => p.chunk.id),
    ),
    loadAssets(db, [...new Set(picked.map((p) => p.chunk.work_id))]),
  ]);

  return {
    query,
    results: picked.map(({ fused, chunk, score }) => ({
      chunk_id: chunk.id,
      score,
      rrf_score: fused.score,
      ranks: { vector: fused.ranks[0] ?? null, keyword: fused.ranks[1] ?? null },
      kind: chunk.kind,
      summary: chunk.summary,
      summary_source: chunk.summary_source,
      text: chunk.text,
      speakers: fromJson<string[]>(chunk.speakers),
      moment_id: chunk.moment_id,
      topics: topics.get(chunk.id) ?? [],
      location: locate(chunk),
      work: {
        id: chunk.work_id,
        title: chunk.title,
        kind: chunk.work_kind,
        show: chunk.show,
        episode_number: chunk.episode_number,
        language: chunk.language,
      },
      assets: assets.get(chunk.work_id) ?? [],
    })),
  };
}

async function vectorSide(
  tenantId: string,
  services: SearchServices,
  query: string,
  filters: ContentFilters,
): Promise<string[]> {
  const [vector] = await services.embed([query], "query");
  if (!vector) return [];
  const matches = await services.vectors.query(vector, {
    topK: CANDIDATES,
    namespace: tenantId,
    filter: vectorFilter(filters),
  });
  return matches.flatMap((m) => idFromVector(m.id, "c") ?? []);
}

/**
 * The metadata the pipeline writes on each chunk vector: `type` is `chunk`, `published_at` is the
 * work's first publication in Unix seconds, and `topic` is the chunk's highest scoring topic.
 */
export function vectorFilter(filters: ContentFilters): VectorFilter {
  const filter: VectorFilter = { type: "chunk" };
  if (filters.show) filter.show = filters.show;
  if (filters.kind) filter.kind = filters.kind;
  if (filters.language) filter.language = filters.language;
  if (filters.topic) filter.topic = filters.topic;
  if (filters.timeliness) filter.timeliness = filters.timeliness;
  if (filters.published_after) filter.published_at = { $gte: Date.parse(filters.published_after) / 1000 };
  return filter;
}

async function keywordSide(db: TenantDb, query: string, filters: ContentFilters): Promise<string[]> {
  const match = ftsQuery(query);
  if (!match) return [];
  const where = filterSql(filters, 3);
  const rows = await db.all<{ id: string }>(
    `SELECT c.id FROM chunks_fts
     JOIN chunks c ON c.seq = chunks_fts.rowid AND c.tenant_id = ?1
     JOIN works w ON w.tenant_id = ?1 AND w.id = c.work_id
     WHERE chunks_fts MATCH ?2${where.sql}
     ORDER BY bm25(chunks_fts)
     LIMIT ${CANDIDATES}`,
    match,
    ...where.params,
  );
  return rows.map((r) => r.id);
}

/** The filters as SQL over `c` (chunks) and `w` (works), numbering its parameters from `first`. */
function filterSql(filters: ContentFilters, first: number): { sql: string; params: SqlValue[] } {
  const params: SqlValue[] = [];
  const param = (value: SqlValue) => `?${first + params.push(value) - 1}`;
  const assetHas = (condition: string) =>
    `EXISTS (SELECT 1 FROM assets a WHERE a.tenant_id = ?1 AND a.work_id = c.work_id AND ${condition})`;

  const clauses: string[] = [];
  if (filters.show) clauses.push(`w.show = ${param(filters.show)}`);
  if (filters.kind) clauses.push(`w.kind = ${param(filters.kind)}`);
  if (filters.language) clauses.push(`w.language = ${param(filters.language)}`);
  if (filters.topic) {
    clauses.push(
      `EXISTS (SELECT 1 FROM chunk_topics ct WHERE ct.tenant_id = ?1 AND ct.chunk_id = c.id AND ct.topic_id = ${param(filters.topic)})`,
    );
  }
  if (filters.published_after) {
    clauses.push(assetHas(`unixepoch(a.published_at) >= unixepoch(${param(filters.published_after)})`));
  }
  if (filters.timeliness) clauses.push(assetHas(`a.timeliness = ${param(filters.timeliness)}`));
  return { sql: clauses.map((c) => `\n       AND ${c}`).join(""), params };
}

async function loadChunks(db: TenantDb, ids: string[], filters: ContentFilters): Promise<LoadedChunk[]> {
  const where = filterSql(filters, 3);
  return db.all<LoadedChunk>(
    `SELECT c.id, c.work_id, c.kind, c.text, c.summary, c.summary_source, c.position, c.char_start, c.char_end,
            c.timing, c.start_ms, c.end_ms, c.speakers, c.moment_id,
            w.title, w.kind AS work_kind, w.show, w.episode_number, w.language
     FROM chunks c
     JOIN works w ON w.tenant_id = ?1 AND w.id = c.work_id
     WHERE c.tenant_id = ?1 AND c.id IN (SELECT value FROM json_each(?2))${where.sql}`,
    JSON.stringify(ids),
    ...where.params,
  );
}

async function loadTopics(db: TenantDb, chunkIds: string[]): Promise<Map<string, ContentResult["topics"]>> {
  const rows = await db.all<{ chunk_id: string; topic_id: string; score: number; source: "moment" | "typesafe" }>(
    `SELECT chunk_id, topic_id, score, source FROM chunk_topics
     WHERE tenant_id = ?1 AND chunk_id IN (SELECT value FROM json_each(?2))
     ORDER BY score DESC`,
    JSON.stringify(chunkIds),
  );
  const topics = new Map<string, ContentResult["topics"]>();
  for (const r of rows) {
    const list = topics.get(r.chunk_id) ?? [];
    list.push({ id: r.topic_id, score: r.score, source: r.source });
    topics.set(r.chunk_id, list);
  }
  return topics;
}

async function loadAssets(db: TenantDb, workIds: string[]): Promise<Map<string, WorkAsset[]>> {
  const rows = await db.all<Omit<WorkAsset, "top_decile"> & { work_id: string; top_decile: 0 | 1 | null }>(
    `SELECT id, work_id, platform, url, title, kind, published_at, timeliness, top_decile, rank_percentile
     FROM assets
     WHERE tenant_id = ?1 AND work_id IN (SELECT value FROM json_each(?2))
     ORDER BY published_at, platform`,
    JSON.stringify(workIds),
  );
  const assets = new Map<string, WorkAsset[]>();
  for (const { work_id, top_decile, ...asset } of rows) {
    const list = assets.get(work_id) ?? [];
    list.push({ ...asset, top_decile: top_decile === null ? null : top_decile === 1 });
    assets.set(work_id, list);
  }
  return assets;
}

const rerankText = (c: LoadedChunk) => (c.summary ? `${c.summary}\n\n${c.text}` : c.text);

export function locate(c: Pick<LoadedChunk, "timing" | "start_ms" | "end_ms" | "position" | "char_start" | "char_end">): Location {
  const exact = c.timing === "exact" && c.start_ms !== null;
  const timestamp = exact ? clock(c.start_ms!) : null;
  return {
    timing: c.timing,
    start_ms: c.start_ms,
    end_ms: c.end_ms,
    timestamp,
    position: c.position,
    char_start: c.char_start,
    char_end: c.char_end,
    label: timestamp ? `at ${timestamp}` : roughly(c.position),
  };
}

function clock(ms: number): string {
  const total = Math.floor(ms / 1000);
  const [h, m, s] = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60];
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

function roughly(position: number): string {
  if (position < 0.1) return "at the start";
  if (position > 0.9) return "near the end";
  const marks: [number, string][] = [
    [1 / 4, "a quarter"],
    [1 / 3, "a third"],
    [1 / 2, "halfway"],
    [2 / 3, "two thirds"],
    [3 / 4, "three quarters"],
  ];
  const [, nearest] = marks.reduce((best, mark) =>
    Math.abs(mark[0] - position) < Math.abs(best[0] - position) ? mark : best,
  );
  return nearest === "halfway" ? "about halfway through" : `about ${nearest} of the way in`;
}
