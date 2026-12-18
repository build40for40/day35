import { fromJson, type TenantDb } from "../db/index.ts";
import type { AssetRow, AudienceMemberRow, OwnedChannel } from "../db/rows.ts";
import { SearchError, type SearchServices } from "./deps.ts";
import { ftsQuery } from "./rrf.ts";
import { audienceQuery, type AudienceQuery } from "./schema.ts";

const CANDIDATES = 50;
const SEGMENT_CANDIDATES = 200;
const DAY_MS = 86_400_000;

/** The most each signal adds to a member's score. Contact can also take away. */
export const WEIGHTS = {
  mention: 0.3,
  semantic: 0.3,
  topics: 0.25,
  segment: 0.15,
  keyword: 0.1,
  relationship: 0.1,
  reach: 0.1,
  contact: 0.1,
} as const;

export type Signal = keyof typeof WEIGHTS;

export interface Reason {
  signal: Signal;
  points: number;
  text: string;
}

export interface Amplifier {
  id: string;
  name: string | null;
  segment: string;
  role: string | null;
  organisation: string | null;
  preferred_channel: string | null;
  languages: string[];
  relationship_to_tenant: string[];
  last_contacted_at: string | null;
  can_amplify: boolean;
  consent: string;
  score: number;
  reasons: Reason[];
}

interface Context {
  /** What to embed and compare with member cards. */
  semanticText: string | null;
  keywordText: string | null;
  topicIds: string[];
  segments: string[];
  languages: string[];
  mentions: Map<string, { role: "guest" | "mentioned"; title: string }>;
}

type MemberRow = Pick<
  AudienceMemberRow,
  | "id"
  | "name"
  | "segment"
  | "role"
  | "organisation"
  | "preferred_channel"
  | "languages"
  | "relationship_to_tenant"
  | "owned_channels"
  | "last_contacted_at"
  | "can_amplify"
  | "consent"
>;

export async function searchAudience(
  db: TenantDb,
  services: SearchServices,
  input: AudienceQuery,
): Promise<{ amplifiers: Amplifier[] }> {
  const query = audienceQuery.parse(input);
  const context = await buildContext(db, query);

  const [semantic, topics, segmentIds, keyword] = await Promise.all([
    semanticCandidates(db, services, context.semanticText),
    topicCandidates(db, context.topicIds),
    segmentCandidates(db, context.segments),
    keywordCandidates(db, context.keywordText),
  ]);

  const ids = new Set([...semantic.keys(), ...topics.keys(), ...segmentIds, ...keyword.keys(), ...context.mentions.keys()]);
  if (ids.size === 0) return { amplifiers: [] };

  const [members, topicLabels, relationshipLabels] = await Promise.all([
    db.all<MemberRow>(
      `SELECT id, name, segment, role, organisation, preferred_channel, languages, relationship_to_tenant,
              owned_channels, last_contacted_at, can_amplify, consent
       FROM audience_members
       WHERE tenant_id = ?1 AND id IN (SELECT value FROM json_each(?2)) AND consent != 'opted_out'`,
      JSON.stringify([...ids]),
    ),
    labels(db, "SELECT id, label_en AS label FROM topics WHERE tenant_id = ?1"),
    labels(db, "SELECT id, label FROM relationships WHERE tenant_id = ?1"),
  ]);

  const today = (services.now ?? (() => new Date()))();
  const segmentSet = new Set(context.segments);
  const amplifiers = members
    .filter((m) => sharesLanguage(fromJson<string[]>(m.languages), context.languages))
    .map((m) => {
      const reasons: Reason[] = [];
      const add = (signal: Signal, points: number, text: string) => {
        if (points !== 0) reasons.push({ signal, points: round(points), text });
      };

      const mention = context.mentions.get(m.id);
      if (mention) {
        add("mention", WEIGHTS.mention, mention.role === "guest" ? `was the guest on "${mention.title}"` : `is mentioned in "${mention.title}"`);
      }

      const similarity = semantic.get(m.id);
      if (similarity !== undefined && similarity > 0) {
        add("semantic", WEIGHTS.semantic * similarity, `their profile is close to this (similarity ${similarity.toFixed(2)})`);
      }

      const shared = topics.get(m.id);
      if (shared && context.topicIds.length > 0) {
        const overlap = [...shared.values()].reduce((sum, w) => sum + Math.min(1, w), 0) / context.topicIds.length;
        const names = [...shared.keys()].map((t) => topicLabels.get(t) ?? t).join(", ");
        add("topics", WEIGHTS.topics * Math.min(1, overlap), `cares about ${names}`);
      }

      if (segmentSet.has(m.segment)) add("segment", WEIGHTS.segment, `in the ${m.segment} segment this content is for`);

      const keywordScore = keyword.get(m.id);
      if (keywordScore !== undefined) {
        add("keyword", WEIGHTS.keyword * keywordScore, "their role, organisation or notes match the search");
      }

      const relationships = fromJson<string[]>(m.relationship_to_tenant).filter((r) => r !== "none");
      if (relationships.length > 0) {
        add("relationship", WEIGHTS.relationship, `relationship: ${relationships.map((r) => relationshipLabels.get(r) ?? r).join(", ")}`);
      }

      const reach = reachOf(m);
      if (reach) add("reach", reach.points, reach.text);

      const contact = contactGap(m.last_contacted_at, today);
      add("contact", contact.points, contact.text);

      return {
        id: m.id,
        name: m.name,
        segment: m.segment,
        role: m.role,
        organisation: m.organisation,
        preferred_channel: m.preferred_channel,
        languages: fromJson<string[]>(m.languages),
        relationship_to_tenant: fromJson<string[]>(m.relationship_to_tenant),
        last_contacted_at: m.last_contacted_at,
        can_amplify: m.can_amplify === 1,
        consent: m.consent,
        score: round(reasons.reduce((sum, r) => sum + r.points, 0)),
        reasons: reasons.sort((a, b) => b.points - a.points),
      };
    })
    .sort((a, b) => b.score - a.score || (a.name ?? a.id).localeCompare(b.name ?? b.id));

  return { amplifiers: amplifiers.slice(0, query.limit) };
}

async function buildContext(db: TenantDb, query: ReturnType<typeof audienceQuery.parse>): Promise<Context> {
  const context: Context = {
    semanticText: query.query ?? null,
    keywordText: query.query ?? null,
    topicIds: [...(query.topic_ids ?? [])],
    segments: [],
    languages: [],
    mentions: new Map(),
  };
  if (!query.asset_id) return context;

  const asset = await db.first<Pick<AssetRow, "id" | "work_id" | "title" | "guest" | "keywords">>(
    "SELECT id, work_id, title, guest, keywords FROM assets WHERE tenant_id = ?1 AND id = ?2",
    query.asset_id,
  );
  if (!asset) throw new SearchError(404, `No asset ${query.asset_id}`);

  // Every platform copy of the work counts: the YouTube copy may carry topics the Spotify one lacks.
  const siblings = asset.work_id
    ? (await db.all<{ id: string }>("SELECT id FROM assets WHERE tenant_id = ?1 AND work_id = ?2", asset.work_id)).map((r) => r.id)
    : [asset.id];
  const ids = JSON.stringify(siblings);

  const [topics, segments, languages, mentions, header] = await Promise.all([
    db.all<{ topic_id: string }>(
      "SELECT DISTINCT topic_id FROM asset_topics WHERE tenant_id = ?1 AND asset_id IN (SELECT value FROM json_each(?2))",
      ids,
    ),
    db.all<{ segment: string }>(
      `SELECT DISTINCT s.value AS segment FROM assets a, json_each(a.audience_segments) s
       WHERE a.tenant_id = ?1 AND a.id IN (SELECT value FROM json_each(?2))`,
      ids,
    ),
    db.all<{ language: string }>(
      "SELECT DISTINCT language FROM assets WHERE tenant_id = ?1 AND id IN (SELECT value FROM json_each(?2)) AND language != 'other'",
      ids,
    ),
    db.all<{ audience_member_id: string; name: string; type: string; role: "guest" | "mentioned" }>(
      `SELECT audience_member_id, name, type, role FROM asset_mentions
       WHERE tenant_id = ?1 AND asset_id IN (SELECT value FROM json_each(?2))`,
      ids,
    ),
    asset.work_id
      ? db.first<{ text: string }>(
          "SELECT text FROM chunks WHERE tenant_id = ?1 AND work_id = ?2 AND kind = 'header' ORDER BY ordinal LIMIT 1",
          asset.work_id,
        )
      : null,
  ]);

  const keywords = fromJson<string[]>(asset.keywords);
  const companies = mentions.filter((m) => m.type === "company").map((m) => m.name);
  const fallback = [asset.title, asset.guest, ...keywords].filter(Boolean).join(" · ");

  context.semanticText = [header?.text ?? fallback, query.query].filter(Boolean).join("\n");
  context.keywordText = query.query ?? ([asset.guest, ...keywords, ...companies].filter(Boolean).join(" ") || null);
  context.topicIds = [...new Set([...context.topicIds, ...topics.map((t) => t.topic_id)])];
  context.segments = segments.map((s) => s.segment);
  context.languages = languages.map((l) => l.language);
  for (const m of mentions) {
    if (!m.audience_member_id) continue;
    const existing = context.mentions.get(m.audience_member_id);
    if (!existing || m.role === "guest") context.mentions.set(m.audience_member_id, { role: m.role, title: asset.title });
  }
  return context;
}

async function semanticCandidates(db: TenantDb, services: SearchServices, text: string | null): Promise<Map<string, number>> {
  if (!text) return new Map();
  const [vector] = await services.embed([text], "query");
  if (!vector) return new Map();
  const matches = await services.vectors.query(vector, { topK: CANDIDATES, namespace: db.tenantId, filter: { type: "member" } });
  if (matches.length === 0) return new Map();
  const rows = await db.all<{ id: string; vector_id: string }>(
    `SELECT id, vector_id FROM audience_members WHERE tenant_id = ?1 AND vector_id IN (SELECT value FROM json_each(?2))`,
    JSON.stringify(matches.map((m) => m.id)),
  );
  const memberFor = new Map(rows.map((r) => [r.vector_id, r.id]));
  return new Map(matches.flatMap((m) => {
    const id = memberFor.get(m.id);
    return id ? [[id, m.score] as const] : [];
  }));
}

/** Each member's matching topics, with the higher of its declared and inferred weights. */
async function topicCandidates(db: TenantDb, topicIds: string[]): Promise<Map<string, Map<string, number>>> {
  if (topicIds.length === 0) return new Map();
  const rows = await db.all<{ audience_member_id: string; topic_id: string; weight: number }>(
    `SELECT audience_member_id, topic_id, MAX(weight) AS weight FROM audience_topics
     WHERE tenant_id = ?1 AND topic_id IN (SELECT value FROM json_each(?2))
     GROUP BY audience_member_id, topic_id`,
    JSON.stringify(topicIds),
  );
  const members = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const topics = members.get(r.audience_member_id) ?? new Map<string, number>();
    topics.set(r.topic_id, r.weight);
    members.set(r.audience_member_id, topics);
  }
  return members;
}

async function segmentCandidates(db: TenantDb, segments: string[]): Promise<string[]> {
  if (segments.length === 0) return [];
  const rows = await db.all<{ id: string }>(
    `SELECT id FROM audience_members
     WHERE tenant_id = ?1 AND segment IN (SELECT value FROM json_each(?2))
     ORDER BY can_amplify DESC, last_contacted_at DESC
     LIMIT ${SEGMENT_CANDIDATES}`,
    JSON.stringify(segments),
  );
  return rows.map((r) => r.id);
}

/** Members whose profile text matches, scored 1 for the best match down towards 0. */
async function keywordCandidates(db: TenantDb, text: string | null): Promise<Map<string, number>> {
  const match = text ? ftsQuery(text) : null;
  if (!match) return new Map();
  const rows = await db.all<{ id: string }>(
    `SELECT m.id FROM audience_fts
     JOIN audience_members m ON m.seq = audience_fts.rowid AND m.tenant_id = ?1
     WHERE audience_fts MATCH ?2
     ORDER BY bm25(audience_fts)
     LIMIT ${CANDIDATES}`,
    match,
  );
  return new Map(rows.map((r, i) => [r.id, 1 - i / rows.length]));
}

async function labels(db: TenantDb, sql: string): Promise<Map<string, string>> {
  return new Map((await db.all<{ id: string; label: string }>(sql)).map((r) => [r.id, r.label]));
}

function sharesLanguage(memberLanguages: string[], contentLanguages: string[]): boolean {
  if (memberLanguages.length === 0 || contentLanguages.length === 0) return true;
  return memberLanguages.some((l) => contentLanguages.includes(l));
}

function reachOf(m: MemberRow): { points: number; text: string } | null {
  if (m.can_amplify !== 1) return null;
  const channels = fromJson<OwnedChannel[]>(m.owned_channels);
  const audience = channels.reduce((sum, c) => sum + (c.audience_size ?? 0), 0);
  const points = 0.04 + Math.min(0.06, 0.015 * Math.log10(1 + audience));
  const biggest = [...channels].sort((a, b) => (b.audience_size ?? 0) - (a.audience_size ?? 0))[0];
  if (!biggest) return { points, text: "can amplify" };
  const size = biggest.audience_size ? `, ${biggest.audience_size.toLocaleString("en-GB")} people` : "";
  return { points: Math.min(WEIGHTS.reach, points), text: `runs ${biggest.name} (${biggest.type}${size})` };
}

/** Favours people not contacted lately, without picking anyone who has gone cold. */
export function contactGap(lastContactedAt: string | null, today: Date): { points: number; text: string } {
  if (!lastContactedAt) return { points: 0.05, text: "never contacted" };
  const days = Math.floor((today.getTime() - Date.parse(lastContactedAt)) / DAY_MS);
  if (days < 14) return { points: -WEIGHTS.contact, text: `contacted ${days} days ago, too soon to ask again` };
  if (days < 45) return { points: 0.03, text: `last contacted ${days} days ago` };
  if (days <= 180) return { points: WEIGHTS.contact, text: `not contacted in ${days} days` };
  return { points: 0.02, text: `last contacted ${days} days ago, may have gone cold` };
}

const round = (n: number) => Math.round(n * 1000) / 1000;
