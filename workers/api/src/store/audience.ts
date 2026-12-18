import { fromJson, now, toJson, type SqlValue, type TenantDb } from "../db/index.ts";
import type { AudienceMemberRow, OwnedChannel } from "../db/rows.ts";
import { audienceFilters, contactLog, StoreError, type AudienceFilters } from "./schema.ts";

const DAY_MS = 86_400_000;

export interface MemberSummary {
  id: string;
  name: string | null;
  segment: string;
  role: string | null;
  organisation: string | null;
  preferred_channel: string | null;
  languages: string[];
  relationship_to_tenant: string[];
  last_contacted_at: string | null;
  days_since_contact: number | null;
  can_amplify: boolean;
  consent: string;
  reach: number;
}

const SUMMARY_COLUMNS = `m.id, m.name, m.segment, m.role, m.organisation, m.preferred_channel, m.languages, m.relationship_to_tenant,
  m.last_contacted_at, m.can_amplify, m.consent, m.owned_channels`;

type SummaryRow = Pick<
  AudienceMemberRow,
  "id" | "name" | "segment" | "role" | "organisation" | "preferred_channel" | "languages" | "relationship_to_tenant" | "last_contacted_at" | "can_amplify" | "consent" | "owned_channels"
>;

export function toMemberSummary(row: SummaryRow, today = new Date()): MemberSummary {
  const { languages, relationship_to_tenant, can_amplify, owned_channels, ...rest } = row;
  return {
    ...rest,
    languages: fromJson(languages),
    relationship_to_tenant: fromJson(relationship_to_tenant),
    days_since_contact: row.last_contacted_at ? Math.floor((today.getTime() - Date.parse(row.last_contacted_at)) / DAY_MS) : null,
    can_amplify: can_amplify === 1,
    reach: fromJson<OwnedChannel[]>(owned_channels).reduce((sum, c) => sum + (c.audience_size ?? 0), 0),
  };
}

export function memberSummaries(db: TenantDb, where: string, params: SqlValue[], tail: string, today?: Date): Promise<MemberSummary[]> {
  return db
    .all<SummaryRow>(`SELECT ${SUMMARY_COLUMNS} FROM audience_members m WHERE m.tenant_id = ?1 AND (${where}) ${tail}`, ...params)
    .then((rows) => rows.map((r) => toMemberSummary(r, today)));
}

export const notContactedSince = (days: number, today: Date) => new Date(today.getTime() - days * DAY_MS).toISOString();

export async function listAudience(db: TenantDb, input: unknown, today = new Date()): Promise<{ audience: MemberSummary[] }> {
  const f: AudienceFilters = audienceFilters.parse(input);
  const params: SqlValue[] = [];
  const p = (value: SqlValue) => `?${params.push(value) + 1}`;
  const clauses = ["1 = 1"];
  if (f.segment) clauses.push(`m.segment = ${p(f.segment)}`);
  if (f.consent) clauses.push(`m.consent = ${p(f.consent)}`);
  if (f.can_amplify !== undefined) clauses.push(`m.can_amplify = ${p(f.can_amplify)}`);
  if (f.topic) {
    clauses.push(`EXISTS (SELECT 1 FROM audience_topics t WHERE t.tenant_id = ?1 AND t.audience_member_id = m.id AND t.topic_id = ${p(f.topic)})`);
  }
  if (f.relationship) clauses.push(`EXISTS (SELECT 1 FROM json_each(m.relationship_to_tenant) WHERE value = ${p(f.relationship)})`);
  if (f.not_contacted_days) {
    clauses.push(`(m.last_contacted_at IS NULL OR unixepoch(m.last_contacted_at) < unixepoch(${p(notContactedSince(f.not_contacted_days, today))}))`);
  }
  if (f.q) {
    const like = p(`%${f.q.replace(/[\\%_]/g, "\\$&")}%`);
    clauses.push(`(m.name LIKE ${like} ESCAPE '\\' OR m.role LIKE ${like} ESCAPE '\\' OR m.organisation LIKE ${like} ESCAPE '\\')`);
  }
  const tail = `ORDER BY m.name COLLATE NOCASE, m.id LIMIT ${p(f.limit)} OFFSET ${p(f.offset)}`;
  return { audience: await memberSummaries(db, clauses.join(" AND "), params, tail, today) };
}

export interface MemberDetail extends MemberSummary {
  linkedin_url: string | null;
  sub_segment: string | null;
  status: string | null;
  city: string | null;
  country: string | null;
  owned_channels: OwnedChannel[];
  segment_fields: Record<string, unknown>;
  topics: { id: string; source: "declared" | "inferred"; weight: number }[];
  mentions: { asset_id: string; title: string; platform: string; url: string; published_at: string; role: "guest" | "mentioned" }[];
  contacts: { at: string; channel: string | null; asset_id: string | null; note: string | null; by: string }[];
}

type DetailRow = AudienceMemberRow & { sub_segment: string | null };

/** One member with their topics, the assets they appear in, and the contacts logged with them. */
export async function getAudienceMember(db: TenantDb, memberId: string, today = new Date()): Promise<MemberDetail | null> {
  const row = await db.first<DetailRow>("SELECT * FROM audience_members WHERE tenant_id = ?1 AND id = ?2", memberId);
  if (!row) return null;
  const [topics, mentions, contacts] = await Promise.all([
    db.all<MemberDetail["topics"][number]>(
      "SELECT topic_id AS id, source, weight FROM audience_topics WHERE tenant_id = ?1 AND audience_member_id = ?2 ORDER BY weight DESC, topic_id",
      memberId,
    ),
    db.all<MemberDetail["mentions"][number]>(
      `SELECT a.id AS asset_id, a.title, a.platform, a.url, a.published_at, am.role
       FROM asset_mentions am JOIN assets a ON a.tenant_id = ?1 AND a.id = am.asset_id
       WHERE am.tenant_id = ?1 AND am.audience_member_id = ?2
       ORDER BY a.published_at DESC`,
      memberId,
    ),
    db.all<{ occurred_at: string; actor: string; asset_id: string | null; payload: string }>(
      "SELECT occurred_at, actor, asset_id, payload FROM events WHERE tenant_id = ?1 AND audience_member_id = ?2 AND type = 'contact' ORDER BY occurred_at DESC LIMIT 20",
      memberId,
    ),
  ]);
  return {
    ...toMemberSummary(row, today),
    linkedin_url: row.linkedin_url,
    sub_segment: row.sub_segment,
    status: row.status,
    city: row.city,
    country: row.country,
    owned_channels: fromJson(row.owned_channels),
    segment_fields: fromJson(row.segment_fields),
    topics,
    mentions,
    contacts: contacts.map((c) => {
      const payload = fromJson<{ channel?: string; note?: string }>(c.payload);
      return { at: c.occurred_at, channel: payload.channel ?? null, asset_id: c.asset_id, note: payload.note ?? null, by: c.actor };
    }),
  };
}

/**
 * Records a contact: an event in the log, and `last_contacted_at` moved forward (never back, so logging an old
 * contact can't hide a newer one). Contacting someone who opted out is refused.
 */
export async function logContact(db: TenantDb, memberId: string, input: unknown, today = new Date()): Promise<MemberDetail | null> {
  const contact = contactLog.parse(input);
  const member = await db.first<{ consent: string }>("SELECT consent FROM audience_members WHERE tenant_id = ?1 AND id = ?2", memberId);
  if (!member) return null;
  if (member.consent === "opted_out") throw new StoreError(409, "This person opted out, so they must not be contacted");

  const at = contact.contacted_at ?? today.toISOString();
  if (Date.parse(at) > today.getTime() + 60_000) throw new StoreError(400, "contacted_at can't be in the future");
  const payload: Record<string, string> = {};
  if (contact.channel) payload.channel = contact.channel;
  if (contact.note) payload.note = contact.note;

  await db.batch([
    db.prepare(
      "INSERT INTO events (tenant_id, id, type, asset_id, audience_member_id, actor, payload, occurred_at) VALUES (?1, ?2, 'contact', ?3, ?4, ?5, ?6, ?7)",
      `evt_${crypto.randomUUID()}`,
      contact.asset_id ?? null,
      memberId,
      contact.by ?? "api",
      toJson(payload),
      at,
    ),
    db.prepare(
      `UPDATE audience_members SET last_contacted_at = ?3, updated_at = ?4
       WHERE tenant_id = ?1 AND id = ?2 AND (last_contacted_at IS NULL OR unixepoch(last_contacted_at) < unixepoch(?3))`,
      memberId,
      at,
      now(),
    ),
  ]);
  return getAudienceMember(db, memberId, today);
}
