import { fromJson, type AudienceMemberRow, type OwnedChannel, type TenantDb } from "../db/index.ts";
import { memberVectorId } from "../search/vectors.ts";
import { embedMembers } from "./embed.ts";
import { resolveMemberMentions } from "./mentions.ts";
import type { PipelineServices } from "./services.ts";

type CardMember = Pick<
  AudienceMemberRow,
  "name" | "role" | "organisation" | "segment" | "city" | "country" | "languages" | "owned_channels" | "segment_fields"
> & { sub_segment: string | null };

export interface CardLabels {
  topics: string[];
  relationships: string[];
}

/**
 * The text a member is found by: who they are, what they care about and where they publish. Contact
 * state (consent, last contact) stays out, because it changes without changing who fits a piece of content.
 */
export function cardText(member: CardMember, labels: CardLabels): string {
  const humanise = (key: string) => key.replaceAll("_", " ");
  const lines = [
    member.name,
    [member.role, member.organisation].filter(Boolean).join(" at "),
    `Segment: ${[member.segment, member.sub_segment].filter(Boolean).map((s) => humanise(s!)).join(", ")}`,
    [member.city, member.country].filter(Boolean).join(", "),
    list("Languages", fromJson<string[]>(member.languages)),
    list("Topics", labels.topics),
    list("Relationship", labels.relationships),
    list(
      "Channels",
      fromJson<OwnedChannel[]>(member.owned_channels).map(
        (c) => `${c.type} ${c.name}${c.audience_size === null ? "" : ` (${c.audience_size.toLocaleString("en-GB")})`}`,
      ),
    ),
    ...Object.entries(fromJson<Record<string, unknown>>(member.segment_fields)).map(([key, value]) => {
      const words = Array.isArray(value) ? value.filter((v) => typeof v === "string") : typeof value === "string" ? [value] : [];
      return list(humanise(key).replace(/^./, (c) => c.toUpperCase()), words as string[]);
    }),
  ];
  return lines.filter((line): line is string => Boolean(line && line.trim())).join("\n");
}

function list(label: string, values: string[]): string | null {
  return values.length > 0 ? `${label}: ${values.join(", ")}` : null;
}

/** Resolves mentions that could be this member, rebuilds their card and embeds it if it changed. */
export async function processAudience(db: TenantDb, services: PipelineServices, memberId: string): Promise<void> {
  const member = await db.first<AudienceMemberRow & { sub_segment: string | null }>(
    "SELECT * FROM audience_members WHERE tenant_id = ?1 AND id = ?2",
    memberId,
  );
  if (!member) return services.log("member_gone", { memberId });

  await resolveMemberMentions(db, member);

  const topics = await db.all<{ label: string }>(
    `SELECT DISTINCT t.label_en AS label FROM audience_topics mt
     JOIN topics t ON t.tenant_id = ?1 AND t.id = mt.topic_id
     WHERE mt.tenant_id = ?1 AND mt.audience_member_id = ?2 ORDER BY t.label_en`,
    memberId,
  );
  const relationships = await db.all<{ label: string }>(
    `SELECT r.label FROM json_each(?2) j JOIN relationships r ON r.tenant_id = ?1 AND r.id = j.value
     WHERE j.value != 'none' ORDER BY r.label`,
    member.relationship_to_tenant,
  );
  const card = cardText(member, { topics: topics.map((t) => t.label), relationships: relationships.map((r) => r.label) });
  if (card !== member.card_text) {
    await db.run("UPDATE audience_members SET card_text = ?2, card_embedded_at = NULL WHERE tenant_id = ?1 AND id = ?3", card, memberId);
  }
  await embedMembers(db, services, { memberId });
}

export async function deleteMemberVector(services: PipelineServices, tenantId: string, memberId: string): Promise<void> {
  await services.vectors.deleteByIds([await memberVectorId(tenantId, memberId)]);
}
