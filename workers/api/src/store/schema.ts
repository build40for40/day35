import { consent, kind, language, platform, segment, TopicSchema } from "@day35/ontology";
import { z } from "zod";

const id = z.string().trim().min(1).max(200);
const isoDate = z
  .string()
  .refine((s) => !Number.isNaN(Date.parse(s)), "must be an ISO 8601 date or time")
  .transform((s) => new Date(s).toISOString());
const limit = (max: number, fallback: number) => z.coerce.number().int().min(1).max(max).default(fallback);
const offset = z.coerce.number().int().min(0).max(10_000).default(0);
const flag = z.union([z.boolean(), z.enum(["true", "false", "1", "0"]).transform((s) => s === "true" || s === "1")]);

export const assetFilters = z.strictObject({
  show: id.optional(),
  kind: kind.optional(),
  platform: platform.optional(),
  language: language.optional(),
  topic: id.optional().describe("A topic id: assets tagged with it"),
  work_id: id.optional(),
  needs_review: flag.optional(),
  top_decile: flag.optional(),
  published_after: isoDate.optional(),
  published_before: isoDate.optional(),
  q: z.string().trim().min(1).max(200).optional().describe("Words in the title or guest"),
  limit: limit(200, 50),
  offset,
});
export type AssetFilters = z.output<typeof assetFilters>;

export const tagUpdate = z.strictObject({
  topics: z
    .array(z.strictObject({ id, confidence: z.number().min(0).max(1).optional() }))
    .max(3)
    .refine((t) => new Set(t.map((x) => x.id)).size === t.length, "each topic once"),
  tagged_by: z.enum(["human", "agent"]).default("human"),
  by: z.string().trim().min(1).max(100).optional().describe("Who made the change, for the tag history"),
});
export type TagUpdate = z.input<typeof tagUpdate>;

export const workFilters = z.strictObject({
  show: id.optional(),
  kind: kind.optional(),
  missing_platform: platform.optional(),
  limit: limit(200, 50),
  offset,
});
export type WorkFilters = z.output<typeof workFilters>;

export const audienceFilters = z.strictObject({
  segment: segment.optional(),
  consent: consent.optional(),
  can_amplify: flag.optional(),
  topic: id.optional(),
  relationship: id.optional(),
  not_contacted_days: z.coerce.number().int().min(1).max(3650).optional().describe("Only people not contacted in this many days, or never"),
  q: z.string().trim().min(1).max(200).optional().describe("Words in the name, role or organisation"),
  limit: limit(200, 50),
  offset,
});
export type AudienceFilters = z.output<typeof audienceFilters>;

export const contactLog = z.strictObject({
  contacted_at: isoDate.optional().describe("When, default now"),
  channel: z.string().trim().min(1).max(50).optional().describe("whatsapp, email, call, linkedin..."),
  asset_id: id.optional().describe("The asset the contact was about, if any"),
  note: z.string().trim().max(500).optional(),
  by: z.string().trim().min(1).max(100).optional(),
});
export type ContactLog = z.input<typeof contactLog>;

export const newTopic = TopicSchema.extend({
  not_belongs: TopicSchema.shape.not_belongs.default(null),
  parent_id: TopicSchema.shape.parent_id.default(null),
  status: z.enum(["active", "suggested"]).default("active"),
});
export type NewTopic = z.input<typeof newTopic>;

export const topicUpdate = newTopic.omit({ id: true }).partial().strict();

export const matchSettlement = z.strictObject({
  asset_id: id,
  candidate_asset_id: id,
  decision: z.enum(["linked", "separate"]),
});
export type MatchSettlement = z.infer<typeof matchSettlement>;

export const GAP_TYPES = ["missing_platform", "missing_derivative", "not_reposted", "not_contacted"] as const;
export type GapType = (typeof GAP_TYPES)[number];

export const gapQuery = z.strictObject({
  types: z
    .preprocess((v) => (typeof v === "string" ? v.split(",").filter(Boolean) : v), z.array(z.enum(GAP_TYPES)).min(1))
    .default([...GAP_TYPES])
    .describe("Which gaps to list. All four by default"),
  repost_days: z.coerce.number().int().min(1).max(3650).default(90).describe("A top decile work counts as not reposted when nothing new went out for it in this many days"),
  contact_days: z.coerce.number().int().min(1).max(3650).default(60).describe("A person counts as not contacted lately after this many days"),
  limit: limit(50, 10).describe("The most items per gap type"),
});
export type GapQuery = z.input<typeof gapQuery>;

export const relatedQuery = z
  .strictObject({
    asset_id: id.optional(),
    work_id: id.optional(),
    audience_member_id: id.optional(),
    limit: limit(50, 10),
  })
  .refine((q) => [q.asset_id, q.work_id, q.audience_member_id].filter(Boolean).length === 1, "give exactly one of asset_id, work_id or audience_member_id");
export type RelatedQuery = z.input<typeof relatedQuery>;

export class StoreError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
