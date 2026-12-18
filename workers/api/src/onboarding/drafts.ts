import {
  AudienceMemberSchema,
  CONTRACT_VERSION,
  REVIEW_THRESHOLD,
  channelType,
  kind,
  language,
  platform,
  preferredChannel,
  segment,
  slug,
} from "@day35/ontology";
import { z } from "zod";
import type { Vocabulary } from "../import/vocabulary.ts";

const text = z.string().trim().min(1);
const day = /^\d{4}-\d{2}-\d{2}$/;

export const contentItem = z.object({
  id: text.optional().describe("Your own stable id. Default `<platform>:<url>`, so adding the same link twice updates it"),
  title: text,
  url: z.url(),
  published_at: z
    .string()
    .refine((value) => day.test(value) || !Number.isNaN(Date.parse(value)), "expected YYYY-MM-DD or an ISO 8601 time")
    .describe("YYYY-MM-DD or an ISO 8601 time"),
  platform: platform.optional().describe("Worked out from the URL when left out"),
  kind: kind.optional().describe("Worked out from the platform when left out: episode for audio and video, post otherwise"),
  show: slug.optional().describe("A show id from the creator's list"),
  language: language.optional().describe("Defaults to the show's language"),
  text: z.string().optional().describe("The transcript or body, if you have it. The brain tags and searches whatever text it gets"),
  guest: text.optional(),
  parent_id: text.optional().describe("For a cut (a short, a carousel), the id of the item it came from"),
  topics: z
    .array(z.object({ id: slug, confidence: z.number().min(0).max(1) }))
    .max(3)
    .optional()
    .describe(`Up to three topic ids from the creator's list, with how sure you are. Below ${REVIEW_THRESHOLD} is flagged for the creator to check`),
});
export type ContentItem = z.infer<typeof contentItem>;

export const amplifierItem = z.object({
  id: text.optional().describe("Your own stable id. Default a slug of the name"),
  name: text,
  segment: segment.optional().describe("Defaults to enthusiast"),
  status: z.enum(["current", "potential"]).optional().describe("For lp, founder and talent only. Defaults to potential"),
  role: text.optional(),
  organisation: text.optional(),
  linkedin_url: z.url().optional(),
  city: text.optional(),
  country: z.string().regex(/^[A-Z]{2}$/).optional().describe("ISO 3166-1 alpha-2, like FR"),
  languages: z.array(z.string().regex(/^[a-z]{2}$/)).optional().describe("ISO 639-1 codes, like fr"),
  topics: z.array(slug).optional().describe("Topic ids from the creator's list that this person cares about"),
  relationships: z.array(slug).min(1).optional().describe("Relationship ids from the creator's list. Defaults to none"),
  channels: z
    .array(z.object({ type: channelType, name: text, audience_size: z.number().int().min(0).optional() }))
    .optional()
    .describe("Their own podcasts, newsletters, YouTube channels and social accounts, which is what makes them an amplifier"),
  preferred_channel: preferredChannel.optional(),
  opted_out: z.boolean().optional().describe("True when they asked not to be contacted. The brain then never suggests them"),
});
export type AmplifierItem = z.infer<typeof amplifierItem>;

const PLATFORM_HOSTS: [z.infer<typeof platform>, RegExp][] = [
  ["youtube", /(^|\.)youtube\.com$|^youtu\.be$/],
  ["spotify", /(^|\.)spotify\.com$/],
  ["apple_podcasts", /^podcasts\.apple\.com$/],
  ["linkedin", /(^|\.)linkedin\.com$/],
  ["instagram", /(^|\.)instagram\.com$/],
  ["tiktok", /(^|\.)tiktok\.com$/],
  ["x", /^(x|twitter)\.com$/],
  ["newsletter", /(^|\.)(substack|beehiiv)\.com$/],
];

export function platformOf(url: string): z.infer<typeof platform> {
  const host = new URL(url).hostname.replace(/^www\./, "");
  return PLATFORM_HOSTS.find(([, pattern]) => pattern.test(host))?.[0] ?? "website";
}

function kindFor(p: z.infer<typeof platform>): z.infer<typeof kind> {
  if (p === "youtube" || p === "spotify" || p === "apple_podcasts") return "episode";
  if (p === "tiktok") return "short";
  if (p === "newsletter") return "email_digest";
  return "post";
}

export function slugify(value: string): string {
  const s = value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return /^[a-z]/.test(s) ? s : s ? `x_${s}` : "item";
}

const METRICS = ["views", "likes", "comments", "shares", "saves", "link_clicks", "watch_time_sec", "avg_completion", "new_followers", "email_open_rate", "email_click_rate"];

/** A full contract asset from the few fields an agent knows at onboarding, tagged by that agent. */
export function draftAsset(item: ContentItem, vocabulary: Pick<Vocabulary, "shows" | "topic_list_version">): Record<string, unknown> {
  const p = item.platform ?? platformOf(item.url);
  const topics = (item.topics ?? []).map((t) => ({ topic: t.id, confidence: t.confidence }));
  const lowest = topics.length > 0 ? Math.min(...topics.map((t) => t.confidence)) : 0;
  const showLanguage = vocabulary.shows.find((s) => s.id === item.show)?.language;
  return {
    contract_version: CONTRACT_VERSION,
    record_type: "asset",
    id: item.id ?? `${p}:${item.url}`,
    title: item.title,
    kind: item.kind ?? kindFor(p),
    show: item.show ?? null,
    episode_number: null,
    language: item.language ?? showLanguage ?? "other",
    platform: p,
    url: item.url,
    published_at: day.test(item.published_at) ? `${item.published_at}T00:00:00Z` : new Date(item.published_at).toISOString().replace(/\.\d{3}Z$/, "Z"),
    parent_id: item.parent_id ?? null,
    text: item.text ?? null,
    moments: [],
    guest: item.guest ?? null,
    people_mentioned: [],
    companies_mentioned: [],
    topics,
    topic_list_version: vocabulary.topic_list_version,
    sub_kind: null,
    sub_platform: null,
    topic_suggestions: [],
    keywords: [],
    timeliness: "unknown",
    missing_derivatives: [],
    audience_segments: [],
    tagged_by: "agent",
    tag_confidence: lowest,
    needs_review: topics.length === 0 || lowest < REVIEW_THRESHOLD,
    tag_history: [],
    ...Object.fromEntries(METRICS.map((m) => [m, null])),
    metrics_updated_at: null,
    rank_percentile: null,
    top_decile: null,
    metric_snapshots: [],
  };
}

const shapes = AudienceMemberSchema.options.map((option) => option.shape);
const shared = Object.keys(shapes[0]!).filter((key) => shapes.every((shape) => key in shape));
const SEGMENT_FIELDS = new Map(shapes.map((shape) => [shape.segment.value, Object.keys(shape).filter((key) => !shared.includes(key))]));
const WITH_STATUS = new Set(["lp", "founder", "talent"]);

/** A full contract audience member from what the creator said about them. Segment details start empty. */
export function draftMember(item: AmplifierItem): Record<string, unknown> {
  const seg = item.segment ?? "enthusiast";
  const extras: Record<string, unknown> = Object.fromEntries((SEGMENT_FIELDS.get(seg) ?? []).map((key) => [key, null]));
  if (seg === "partner") extras.partner_type = "other_partner";
  return {
    contract_version: CONTRACT_VERSION,
    record_type: "audience_member",
    id: item.id ?? slugify(item.name),
    name: item.name,
    linkedin_url: item.linkedin_url ?? null,
    sub_segment: null,
    segment: seg,
    status: WITH_STATUS.has(seg) ? (item.status ?? "potential") : null,
    role: item.role ?? null,
    organisation: item.organisation ?? null,
    city: item.city ?? null,
    country: item.country ?? null,
    languages: [...new Set(item.languages ?? [])],
    topics: [...new Set(item.topics ?? [])],
    preferred_channel: item.preferred_channel ?? null,
    relationship_to_tenant: item.relationships ? [...new Set(item.relationships)] : ["none"],
    last_contacted_at: null,
    can_amplify: true,
    owned_channels: (item.channels ?? []).map((c) => ({ type: c.type, name: c.name, audience_size: c.audience_size ?? null })),
    consent: item.opted_out ? "opted_out" : "unknown",
    ...extras,
  };
}

export const vocabularyInput = z.object({
  shows: z
    .array(z.object({ id: slug.optional(), label: text, language }))
    .min(1)
    .optional()
    .describe("Every show, podcast, newsletter or series. Ids default to a slug of the label"),
  topics: z
    .array(
      z.object({
        id: slug.optional(),
        label: text.describe("In the creator's own words"),
        label_fr: text.optional(),
        belongs: text.describe("One sentence on what belongs in it. This is what tagging reads, so make it specific"),
        not_belongs: text.optional().describe("What looks like it but doesn't count"),
        parent_id: slug.optional().describe("For a sub-topic, the id of its top-level topic"),
      }),
    )
    .min(1)
    .optional()
    .describe("Every topic, five to fifteen is plenty. Ids default to a slug of the label"),
  relationships: z
    .array(z.object({ id: slug.optional(), label: text }))
    .optional()
    .describe("How the creator knows people (guest, client, investor). `none`, for strangers, is always kept"),
});
export type VocabularyInput = z.infer<typeof vocabularyInput>;

const withIds = <T extends { id?: string; label: string }>(items: T[]) => items.map((item) => ({ ...item, id: item.id ?? slugify(item.label) }));

/** The tenant's lists in the contract's shape, from the lighter shape agents send. */
export function draftVocabulary(input: VocabularyInput) {
  return {
    shows: input.shows && withIds(input.shows).map(({ id, label, language: l }) => ({ id, label, language: l })),
    topics:
      input.topics &&
      withIds(input.topics).map((t) => ({
        id: t.id,
        parent_id: t.parent_id ?? null,
        label_en: t.label,
        label_fr: t.label_fr ?? t.label,
        belongs: t.belongs,
        not_belongs: t.not_belongs ?? null,
      })),
    relationships:
      input.relationships &&
      [...withIds(input.relationships).filter((r) => r.id !== "none"), { id: "none", label: "No relationship" }].map(({ id, label }) => ({ id, label })),
  };
}
