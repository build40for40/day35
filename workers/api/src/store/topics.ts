import { z } from "zod";
import type { TenantDb } from "../db/index.ts";
import { newTopic, StoreError, topicUpdate } from "./schema.ts";

export interface TopicRecord {
  id: string;
  parent_id: string | null;
  label_en: string;
  label_fr: string;
  belongs: string;
  not_belongs: string | null;
  status: "active" | "suggested";
  assets: number;
}

const statusFilter = z.enum(["active", "suggested"]).optional();

export async function listTopics(db: TenantDb, status?: string): Promise<{ topic_list_version: number; topics: TopicRecord[] }> {
  const wanted = statusFilter.parse(status ?? undefined);
  const [tenant, topics] = await Promise.all([
    db.first<{ topic_list_version: number }>("SELECT topic_list_version FROM tenants WHERE id = ?1"),
    db.all<TopicRecord>(
      `SELECT t.id, t.parent_id, t.label_en, t.label_fr, t.belongs, t.not_belongs, t.status,
              (SELECT count(*) FROM asset_topics at WHERE at.tenant_id = ?1 AND at.topic_id = t.id) AS assets
       FROM topics t WHERE t.tenant_id = ?1 AND (?2 IS NULL OR t.status = ?2)
       ORDER BY COALESCE(t.parent_id, t.id), t.parent_id IS NOT NULL, t.id`,
      wanted ?? null,
    ),
  ]);
  return { topic_list_version: tenant?.topic_list_version ?? 1, topics };
}

const getTopic = (db: TenantDb, id: string) =>
  db.first<TopicRecord>(
    `SELECT id, parent_id, label_en, label_fr, belongs, not_belongs, status,
            (SELECT count(*) FROM asset_topics WHERE tenant_id = ?1 AND topic_id = ?2) AS assets
     FROM topics WHERE tenant_id = ?1 AND id = ?2`,
    id,
  );

async function checkParent(db: TenantDb, id: string, parentId: string | null): Promise<void> {
  if (!parentId) return;
  if (parentId === id) throw new StoreError(400, "A topic can't be its own parent");
  const parent = await db.first<{ parent_id: string | null }>("SELECT parent_id FROM topics WHERE tenant_id = ?1 AND id = ?2", parentId);
  if (!parent) throw new StoreError(400, `No topic ${parentId} to be the parent`);
  if (parent.parent_id) throw new StoreError(400, `${parentId} is already a sub-topic, and topics go two levels deep at most`);
  const children = await db.first<{ n: number }>("SELECT count(*) AS n FROM topics WHERE tenant_id = ?1 AND parent_id = ?2", id);
  if (children && children.n > 0) throw new StoreError(400, `${id} has sub-topics, so it can't become one`);
}

const raiseVersion = (db: TenantDb) => db.prepare("UPDATE tenants SET topic_list_version = topic_list_version + 1 WHERE id = ?1");

/** Adds a topic. An active one raises the tenant's topic list version, so older tags show up as needing a re-tag. */
export async function addTopic(db: TenantDb, input: unknown): Promise<TopicRecord> {
  const t = newTopic.parse(input);
  if (await getTopic(db, t.id)) throw new StoreError(409, `Topic ${t.id} already exists`);
  await checkParent(db, t.id, t.parent_id);
  await db.batch([
    db.prepare(
      "INSERT INTO topics (tenant_id, id, parent_id, label_en, label_fr, belongs, not_belongs, status) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
      t.id,
      t.parent_id,
      t.label_en,
      t.label_fr,
      t.belongs,
      t.not_belongs,
      t.status,
    ),
    ...(t.status === "active" ? [raiseVersion(db)] : []),
  ]);
  return (await getTopic(db, t.id))!;
}

/** Edits a topic. Setting `status` to `active` accepts a suggested topic, which raises the topic list version. */
export async function updateTopic(db: TenantDb, id: string, input: unknown): Promise<TopicRecord | null> {
  const update = topicUpdate.parse(input);
  const current = await getTopic(db, id);
  if (!current) return null;
  if (update.parent_id !== undefined) await checkParent(db, id, update.parent_id);
  const next = { ...current, ...update };
  const accepted = current.status === "suggested" && next.status === "active";
  if (current.status === "active" && next.status === "suggested" && current.assets > 0) {
    throw new StoreError(409, `${id} tags ${current.assets} assets, so it can't go back to suggested`);
  }
  await db.batch([
    db.prepare(
      "UPDATE topics SET parent_id = ?3, label_en = ?4, label_fr = ?5, belongs = ?6, not_belongs = ?7, status = ?8 WHERE tenant_id = ?1 AND id = ?2",
      id,
      next.parent_id,
      next.label_en,
      next.label_fr,
      next.belongs,
      next.not_belongs,
      next.status,
    ),
    ...(accepted ? [raiseVersion(db)] : []),
  ]);
  return getTopic(db, id);
}

/** Rejects a suggested topic. Active topics stay: they change through `PUT /vocabulary/topics`. */
export async function rejectTopic(db: TenantDb, id: string): Promise<boolean> {
  const current = await getTopic(db, id);
  if (!current) return false;
  if (current.status !== "suggested") throw new StoreError(409, `${id} is active. Replace the list with PUT /vocabulary/topics to remove it`);
  await db.run("DELETE FROM topics WHERE tenant_id = ?1 AND id = ?2 AND status = 'suggested'", id);
  return true;
}
