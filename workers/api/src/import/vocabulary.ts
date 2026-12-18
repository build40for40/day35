import { listIds, type Relationship, type Show, type Topic } from "@day35/ontology";
import { toJson, type TenantDb } from "../db/index.ts";

export interface Vocabulary {
  topics: Topic[];
  shows: Show[];
  relationships: Relationship[];
}

export async function readVocabulary(db: TenantDb): Promise<Vocabulary> {
  const [topics, shows, relationships] = await Promise.all([
    db.all<Topic>("SELECT id, label_en, label_fr, belongs, not_belongs FROM topics WHERE tenant_id = ?1 ORDER BY id"),
    db.all<Show>("SELECT id, label, language FROM shows WHERE tenant_id = ?1 ORDER BY id"),
    db.all<Relationship>("SELECT id, label FROM relationships WHERE tenant_id = ?1 ORDER BY id"),
  ]);
  return { topics, shows, relationships };
}

export async function readVocabularyIds(db: TenantDb) {
  const { topics, shows, relationships } = await readVocabulary(db);
  return { topicIds: listIds(topics), showIds: listIds(shows), relationshipIds: listIds(relationships) };
}

const dropOthers = (db: TenantDb, table: string, ids: string[]) =>
  db.prepare(`DELETE FROM ${table} WHERE tenant_id = ?1 AND id NOT IN (SELECT value FROM json_each(?2))`, toJson(ids));

export async function replaceTopics(db: TenantDb, topics: Topic[]): Promise<void> {
  await db.batch([
    dropOthers(db, "topics", topics.map((t) => t.id)),
    ...topics.map((t) =>
      db.prepare(
        `INSERT INTO topics (tenant_id, id, label_en, label_fr, belongs, not_belongs, status) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'active')
         ON CONFLICT (tenant_id, id) DO UPDATE SET label_en = excluded.label_en, label_fr = excluded.label_fr,
           belongs = excluded.belongs, not_belongs = excluded.not_belongs, status = 'active'`,
        t.id,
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
