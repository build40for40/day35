import { z } from "zod";
import { BROADNESS, CONTRACT_VERSION, kind, language, platform, segment, slug } from "./enums.ts";

const text = z.string().min(1);

/**
 * A topic is a record, not just a label. The `belongs` and `not_belongs` lines are what an agent reads to decide,
 * so they matter more than the name.
 */
export const TopicSchema = z.strictObject({
  id: slug,
  /** Null for a top-level topic. A sub-topic names its parent, which must itself be top-level (two levels at most). */
  parent_id: slug.nullable(),
  label_en: text,
  label_fr: text,
  belongs: text,
  not_belongs: text.nullable(),
});
export const ShowSchema = z.strictObject({ id: slug, label: text, language });
export const RelationshipSchema = z.strictObject({ id: slug, label: text });

export type Topic = z.infer<typeof TopicSchema>;
export type Show = z.infer<typeof ShowSchema>;
export type Relationship = z.infer<typeof RelationshipSchema>;

function list<T extends { id: string }>(item: z.ZodType<T>) {
  return z.array(item).superRefine((items, ctx) => {
    const ids = items.map((entry) => entry.id);
    const repeated = ids.filter((id, index) => ids.indexOf(id) !== index);
    if (repeated.length > 0) ctx.addIssue({ code: "custom", message: `has duplicate ids: ${[...new Set(repeated)].join(", ")}` });
  });
}

/** A tenant's own lists, in the shape of the files in `seeds/<tenant>/`. The contract fixes the shape and the tenant supplies the values. */
export const TopicListSchema = list(TopicSchema).superRefine((topics, ctx) => {
  const byId = new Map(topics.map((topic) => [topic.id, topic]));
  topics.forEach((topic, index) => {
    if (topic.parent_id === null) return;
    const issue = (message: string) => ctx.addIssue({ code: "custom", path: [index, "parent_id"], message });
    const parent = byId.get(topic.parent_id);
    if (topic.parent_id === topic.id) issue("a topic cannot be its own parent");
    else if (!parent) issue(`"${topic.parent_id}" is not in the list`);
    else if (parent.parent_id !== null) issue(`"${parent.id}" is itself a sub-topic, and topics go two levels at most`);
  });
});
export const ShowListSchema = list(ShowSchema);
export const RelationshipListSchema = list(RelationshipSchema);

/**
 * A sub-value narrows one of the contract's fixed lists (kind, platform, segment). The top level stays fixed in the contract
 * because rules key off it, and the tenant's sub-values are data. `parent` must be a value of that fixed list.
 */
function subList<T extends z.ZodEnum<Record<string, string>>>(parents: T) {
  return list(z.strictObject({ id: slug, parent: parents, label: text }));
}
export const SubKindListSchema = subList(kind);
export const SubPlatformListSchema = subList(platform);
export const SubSegmentListSchema = subList(segment);
export type SubValue = { id: string; parent: string; label: string };

const reasons = z.enum(["reach", "mixed", "hesitation", "overrides"]);

/**
 * An agent's proposal to split a broad topic into sub-topics. It is a record so a person can approve or reject it later,
 * and so the evidence stays with the decision. Approving it adds the children to the tenant's topic list.
 */
export const TopicProposalSchema = z
  .strictObject({
    contract_version: z.literal(CONTRACT_VERSION),
    record_type: z.literal("topic_proposal"),
    id: slug,
    parent_topic: slug,
    children: z
      .array(
        z.strictObject({
          id: slug,
          label_en: text,
          label_fr: text,
          belongs: text,
          not_belongs: text.nullable(),
          example_asset_ids: z.array(text).min(1),
        }),
      )
      .min(2),
    /** Which broadness tests flagged the parent. */
    reasons: z.array(reasons).min(1),
    /** Items and assets the split would cover, counted when it was proposed. */
    item_count: z.number().int().min(BROADNESS.minSubtagItems),
    asset_count: z.number().int().min(BROADNESS.minSubtagAssets),
    status: z.enum(["proposed", "approved", "rejected"]),
    proposed_at: z.iso.datetime(),
    decided_at: z.iso.datetime().nullable(),
    decided_by: text.nullable(),
  })
  .superRefine((proposal, ctx) => {
    const complete = proposal.decided_at !== null && proposal.decided_by !== null;
    const empty = proposal.decided_at === null && proposal.decided_by === null;
    if (proposal.status === "proposed" ? !empty : !complete) {
      ctx.addIssue({ code: "custom", path: ["status"], message: "decided_at and decided_by are set exactly when status is approved or rejected" });
    }
    const ids = proposal.children.map((child) => child.id);
    if (new Set(ids).size !== ids.length) ctx.addIssue({ code: "custom", path: ["children"], message: "has duplicate child ids" });
    if (ids.includes(proposal.parent_topic)) ctx.addIssue({ code: "custom", path: ["children"], message: "a child cannot reuse the parent's id" });
  });
export type TopicProposal = z.infer<typeof TopicProposalSchema>;

export const listIds = (items: readonly { id: string }[]): Set<string> => new Set(items.map((item) => item.id));
