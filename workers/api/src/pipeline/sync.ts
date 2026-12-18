import { textHash } from "@day35/chunker";
import { now, type AssetRow, type TenantDb, type WorkRow } from "../db/index.ts";
import { chunkVectorId } from "../search/vectors.ts";
import { enrichChunks, rechunk, type SourceWork } from "./chunks.ts";
import { embedChunks } from "./embed.ts";
import type { PipelineServices } from "./services.ts";

type WorkAsset = Pick<AssetRow, "id" | "kind" | "show" | "episode_number" | "title" | "language" | "guest" | "text" | "published_at"> & {
  moments: number;
};

/**
 * Brings a work up to date with its assets: the source asset (longest text, then earliest), the
 * fields it takes from it, its chunks if what they're cut from changed, their summaries and topics,
 * and their vectors. Drops the work if it has no assets left. Safe to run any number of times.
 */
export async function syncWork(db: TenantDb, services: PipelineServices, workId: string): Promise<void> {
  const assets = await db.all<WorkAsset>(
    `SELECT a.id, a.kind, a.show, a.episode_number, a.title, a.language, a.guest, a.text, a.published_at,
       (SELECT count(*) FROM asset_moments m WHERE m.tenant_id = ?1 AND m.asset_id = a.id) AS moments
     FROM assets a WHERE a.tenant_id = ?1 AND a.work_id = ?2
     ORDER BY length(coalesce(a.text, '')) DESC, a.published_at, a.id`,
    workId,
  );
  const source = assets[0];
  if (!source) return dropWork(db, services, workId);

  await db.run(
    `UPDATE works SET kind = ?2, show = ?3, episode_number = ?4, title = ?5, language = ?6, source_asset_id = ?7, updated_at = ?8
     WHERE tenant_id = ?1 AND id = ?9`,
    source.kind,
    source.show,
    source.episode_number,
    source.title,
    source.language,
    source.id,
    now(),
    workId,
  );

  const momentAsset = source.moments > 0 ? source : [...assets].sort((a, b) => b.moments - a.moments)[0]!;
  const work: SourceWork = {
    id: workId,
    input: {
      show: source.show,
      title: source.title,
      guest: source.guest,
      language: source.language,
      kind: source.kind,
      text: source.text,
    },
    momentAssetId: momentAsset.moments > 0 ? momentAsset.id : null,
  };

  const current = await db.first<Pick<WorkRow, "text_hash">>("SELECT text_hash FROM works WHERE tenant_id = ?1 AND id = ?2", workId);
  const hash = await textHash(JSON.stringify(work.input));
  if (current?.text_hash !== hash) await rechunk(db, services, work, hash);
  await enrichChunks(db, services, work);
  await embedChunks(db, services, { workId });
}

/** Deletes the work's vectors, then the work and its chunks, and unhooks clips that pointed at it. */
export async function dropWork(db: TenantDb, services: PipelineServices, workId: string): Promise<void> {
  const chunks = await db.all<{ id: string }>("SELECT id FROM chunks WHERE tenant_id = ?1 AND work_id = ?2", workId);
  if (chunks.length > 0) await services.vectors.deleteByIds(chunks.map((c) => chunkVectorId(c.id)));
  await db.batch([
    db.prepare("DELETE FROM works WHERE tenant_id = ?1 AND id = ?2", workId),
    db.prepare("UPDATE works SET parent_work_id = NULL WHERE tenant_id = ?1 AND parent_work_id = ?2", workId),
  ]);
}

/** Works whose source asset is gone: after a delete, each is rebuilt from the assets it has left, or dropped. */
export async function staleWorks(db: TenantDb): Promise<string[]> {
  const rows = await db.all<{ id: string }>(
    `SELECT w.id FROM works w
     WHERE w.tenant_id = ?1
       AND (w.source_asset_id IS NULL
         OR NOT EXISTS (SELECT 1 FROM assets a WHERE a.tenant_id = ?1 AND a.id = w.source_asset_id AND a.work_id = w.id))
     ORDER BY w.id`,
  );
  return rows.map((r) => r.id);
}
