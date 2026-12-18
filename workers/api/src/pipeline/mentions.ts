import { toJson, type AssetMentionRow, type TenantDb } from "../db/index.ts";

type Mention = Pick<AssetMentionRow, "asset_id" | "name" | "type" | "role">;

interface Member {
  id: string;
  name: string | null;
  linkedin_url: string | null;
}

/** `in/<slug>` for a LinkedIn profile URL, so `https://www.linkedin.com/in/Jo-Doe/` and `linkedin.com/in/jo-doe` agree. */
export function linkedinKey(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }
  if (!/(^|\.)linkedin\.com$/i.test(url.hostname)) return null;
  const match = /^\/in\/([^/]+)/i.exec(url.pathname);
  return match ? `in/${decodeURIComponent(match[1]!).toLowerCase()}` : null;
}

const nameKey = (name: string) => name.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase();

/** A mention's member: by LinkedIn URL when the mention is one, otherwise the only member with exactly that name. */
export function matchMember(mention: string, members: readonly Member[]): string | null {
  const linkedin = linkedinKey(mention);
  if (linkedin) return members.find((m) => linkedinKey(m.linkedin_url) === linkedin)?.id ?? null;
  const named = members.filter((m) => m.name !== null && nameKey(m.name) === nameKey(mention));
  return named.length === 1 ? named[0]!.id : null;
}

/** Links unresolved person mentions to audience members. Links already made are kept. */
export async function resolveMentions(db: TenantDb, mentions: readonly Mention[]): Promise<void> {
  const people = mentions.filter((m) => m.type === "person");
  if (people.length === 0) return;

  const hasUrl = people.some((m) => linkedinKey(m.name) !== null);
  const members = await db.all<Member>(
    `SELECT id, name, linkedin_url FROM audience_members
     WHERE tenant_id = ?1
       AND (lower(trim(name)) IN (SELECT lower(trim(value)) FROM json_each(?2))
         OR (?3 AND linkedin_url LIKE '%linkedin.com/in/%'))`,
    toJson(people.map((m) => m.name)),
    hasUrl,
  );

  const writes = people.flatMap((m) => {
    const memberId = matchMember(m.name, members);
    return memberId === null
      ? []
      : [
          db.prepare(
            `UPDATE asset_mentions SET audience_member_id = ?2
             WHERE tenant_id = ?1 AND asset_id = ?3 AND name = ?4 AND type = ?5 AND role = ?6 AND audience_member_id IS NULL`,
            memberId,
            m.asset_id,
            m.name,
            m.type,
            m.role,
          ),
        ];
  });
  if (writes.length > 0) await db.batch(writes);
}

export async function resolveAssetMentions(db: TenantDb, assetId: string): Promise<void> {
  const mentions = await db.all<Mention>(
    "SELECT asset_id, name, type, role FROM asset_mentions WHERE tenant_id = ?1 AND asset_id = ?2 AND audience_member_id IS NULL",
    assetId,
  );
  await resolveMentions(db, mentions);
}

/**
 * After a member changes: unlinks mentions of them that no longer match (a renamed member), then
 * resolves every unresolved mention that could be them.
 */
export async function resolveMemberMentions(db: TenantDb, member: Member): Promise<void> {
  const linked = await db.all<Mention>(
    "SELECT asset_id, name, type, role FROM asset_mentions WHERE tenant_id = ?1 AND audience_member_id = ?2",
    member.id,
  );
  const stale = linked.filter((m) => matchMember(m.name, [member]) !== member.id);
  if (stale.length > 0) {
    await db.batch(
      stale.map((m) =>
        db.prepare(
          "UPDATE asset_mentions SET audience_member_id = NULL WHERE tenant_id = ?1 AND asset_id = ?2 AND name = ?3 AND type = ?4 AND role = ?5",
          m.asset_id,
          m.name,
          m.type,
          m.role,
        ),
      ),
    );
  }

  const open = await db.all<Mention>(
    `SELECT asset_id, name, type, role FROM asset_mentions
     WHERE tenant_id = ?1 AND audience_member_id IS NULL AND type = 'person'
       AND (lower(trim(name)) = lower(trim(?2)) OR name LIKE '%linkedin.com/in/%')`,
    member.name ?? "",
  );
  await resolveMentions(db, [...open.filter((m) => matchMember(m.name, [member]) === member.id), ...stale]);
}
