import type { TenantDb } from "../db/index.ts";
import type { WorkRow } from "../db/rows.ts";
import { workFilters, type WorkFilters } from "./schema.ts";

/** A platform is expected for a show and kind once at least two of its works, and at least half of them, are on it. */
const EXPECTED_SHARE = 0.5;
const EXPECTED_MIN_WORKS = 2;

export interface WorkPlatform {
  asset_id: string;
  platform: string;
  url: string;
  published_at: string;
}

export interface WorkSummary extends Pick<WorkRow, "id" | "kind" | "show" | "episode_number" | "title" | "language" | "parent_work_id"> {
  first_published_at: string;
  last_published_at: string;
  platforms: WorkPlatform[];
  /** Platforms most of this show's works of the same kind are on, that this one isn't. */
  missing_platforms: string[];
}

type Row = Pick<WorkRow, "id" | "kind" | "show" | "episode_number" | "title" | "language" | "parent_work_id"> & {
  asset_id: string;
  platform: string;
  url: string;
  published_at: string;
};

/**
 * The tenant's works with every platform they're out on, newest first. A work's `missing_platforms` compares it
 * with the other works of its show and kind, so a show that's always on YouTube and Spotify flags an episode
 * that only made it to YouTube. Clips (works with a parent work) and works with no show expect nothing.
 */
export async function listWorks(db: TenantDb, input: unknown = {}): Promise<{ works: WorkSummary[] }> {
  const f: WorkFilters = workFilters.parse(input);
  const rows = await db.all<Row>(
    `SELECT w.id, w.kind, w.show, w.episode_number, w.title, w.language, w.parent_work_id,
            a.id AS asset_id, a.platform, a.url, a.published_at
     FROM works w JOIN assets a ON a.tenant_id = ?1 AND a.work_id = w.id
     WHERE w.tenant_id = ?1
     ORDER BY a.published_at, a.platform`,
  );

  const works = new Map<string, WorkSummary>();
  for (const r of rows) {
    const work = works.get(r.id) ?? {
      id: r.id,
      kind: r.kind,
      show: r.show,
      episode_number: r.episode_number,
      title: r.title,
      language: r.language,
      parent_work_id: r.parent_work_id,
      first_published_at: r.published_at,
      last_published_at: r.published_at,
      platforms: [],
      missing_platforms: [],
    };
    work.platforms.push({ asset_id: r.asset_id, platform: r.platform, url: r.url, published_at: r.published_at });
    work.last_published_at = r.published_at;
    works.set(r.id, work);
  }

  const groups = new Map<string, WorkSummary[]>();
  for (const work of works.values()) {
    if (!work.show || work.parent_work_id) continue;
    const key = `${work.show}\u0000${work.kind}`;
    groups.set(key, [...(groups.get(key) ?? []), work]);
  }
  for (const group of groups.values()) {
    const counts = new Map<string, number>();
    for (const work of group) for (const platform of new Set(work.platforms.map((p) => p.platform))) counts.set(platform, (counts.get(platform) ?? 0) + 1);
    const expected = [...counts].filter(([, n]) => n >= EXPECTED_MIN_WORKS && n / group.length >= EXPECTED_SHARE).map(([platform]) => platform);
    for (const work of group) {
      const on = new Set(work.platforms.map((p) => p.platform));
      work.missing_platforms = expected.filter((p) => !on.has(p)).sort();
    }
  }

  const list = [...works.values()]
    .filter((w) => !f.show || w.show === f.show)
    .filter((w) => !f.kind || w.kind === f.kind)
    .filter((w) => !f.missing_platform || w.missing_platforms.includes(f.missing_platform))
    .sort((a, b) => b.first_published_at.localeCompare(a.first_published_at) || a.id.localeCompare(b.id));
  return { works: list.slice(f.offset, f.offset + f.limit) };
}
