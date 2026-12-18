import { listIds, type Options, type Relationship, type Show, type SubValue, type Topic } from "@day35/ontology";
import { toJson, type TenantDb } from "../db/index.ts";

/** The fixed contract lists a tenant can narrow, keyed by the name of their seed file and route. */
export const SUB_LISTS = { "sub-kinds": "kind", "sub-platforms": "platform", "sub-segments": "segment" } as const;
export type SubListName = keyof typeof SUB_LISTS;

export interface Vocabulary {
  topic_list_version: number;
  topics: Topic[];
  shows: Show[];
  relationships: Relationship[];
  sub_kinds: SubValue[];
  sub_platforms: SubValue[];
  sub_segments: SubValue[];
}

export async function readVocabulary(db: TenantDb): Promise<Vocabulary> {
  const subs = (list: string) => db.all<SubValue>("SELECT id, parent, label FROM sub_values WHERE tenant_id = ?1 AND list = ?2 ORDER BY id", list);
  const [tenant, topics, shows, relationships, sub_kinds, sub_platforms, sub_segments] = await Promise.all([
    db.first<{ topic_list_version: number }>("SELECT topic_list_version FROM tenants WHERE id = ?1"),
    db.all<Topic>("SELECT id, parent_id, label_en, label_fr, belongs, not_belongs FROM topics WHERE tenant_id = ?1 ORDER BY id"),
    db.all<Show>("SELECT id, label, language FROM shows WHERE tenant_id = ?1 ORDER BY id"),
    db.all<Relationship>("SELECT id, label FROM relationships WHERE tenant_id = ?1 ORDER BY id"),
    subs("kind"),
    subs("platform"),
    subs("segment"),
  ]);
  return { topic_list_version: tenant?.topic_list_version ?? 1, topics, shows, relationships, sub_kinds, sub_platforms, sub_segments };
}

/** The tenant's lists in the shape `validateJsonl` takes. */
export async function validationOptions(db: TenantDb): Promise<Options> {
  const v = await readVocabulary(db);
  const parents = (subs: SubValue[]) => new Map(subs.map((s) => [s.id, s.parent]));
  return {
    topicIds: listIds(v.topics),
    showIds: listIds(v.shows),
    relationshipIds: listIds(v.relationships),
    subKinds: parents(v.sub_kinds),
    subPlatforms: parents(v.sub_platforms),
    subSegments: parents(v.sub_segments),
    topicListVersion: v.topic_list_version,
  };
}

const dropOthers = (db: TenantDb, table: string, ids: string[]) =>
  db.prepare(`DELETE FROM ${table} WHERE tenant_id = ?1 AND id NOT IN (SELECT value FROM json_each(?2))`, toJson(ids));

/** Replaces the topic list, and raises the tenant's topic list version when it adds a topic, so older tags show up as needing a re-tag. */
export async function replaceTopics(db: TenantDb, topics: Topic[]): Promise<void> {
  const ids = topics.map((t) => t.id);
  await db.batch([
    db.prepare(
      `UPDATE tenants SET topic_list_version = topic_list_version + 1 WHERE id = ?1
       AND EXISTS (SELECT 1 FROM json_each(?2) WHERE value NOT IN (SELECT id FROM topics WHERE tenant_id = ?1))`,
      toJson(ids),
    ),
    dropOthers(db, "topics", ids),
    ...topics.map((t) =>
      db.prepare(
        `INSERT INTO topics (tenant_id, id, parent_id, label_en, label_fr, belongs, not_belongs, status) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'active')
         ON CONFLICT (tenant_id, id) DO UPDATE SET parent_id = excluded.parent_id, label_en = excluded.label_en, label_fr = excluded.label_fr,
           belongs = excluded.belongs, not_belongs = excluded.not_belongs, status = 'active'`,
        t.id,
        t.parent_id,
        t.label_en,
        t.label_fr,
        t.belongs,
        t.not_belongs,
      ),
    ),
  ]);
}

export async function replaceShows(db: TenantDb, shows: Show[]): Promise<void> {
  await db.batch([
    dropOthers(db, "shows", shows.map((s) => s.id)),
    ...shows.map((s) =>
      db.prepare(
        `INSERT INTO shows (tenant_id, id, label, language) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (tenant_id, id) DO UPDATE SET label = excluded.label, language = excluded.language`,
        s.id,
        s.label,
        s.language,
      ),
    ),
  ]);
}

export async function replaceRelationships(db: TenantDb, relationships: Relationship[]): Promise<void> {
  await db.batch([
    dropOthers(db, "relationships", relationships.map((r) => r.id)),
    ...relationships.map((r) =>
      db.prepare(
        `INSERT INTO relationships (tenant_id, id, label) VALUES (?1, ?2, ?3)
         ON CONFLICT (tenant_id, id) DO UPDATE SET label = excluded.label`,
        r.id,
        r.label,
      ),
    ),
  ]);
}

export async function replaceSubValues(db: TenantDb, name: SubListName, values: SubValue[]): Promise<void> {
  const list = SUB_LISTS[name];
  await db.batch([
    db.prepare("DELETE FROM sub_values WHERE tenant_id = ?1 AND list = ?2", list),
    ...values.map((v) => db.prepare("INSERT INTO sub_values (tenant_id, list, id, parent, label) VALUES (?1, ?2, ?3, ?4, ?5)", list, v.id, v.parent, v.label)),
  ]);
}
