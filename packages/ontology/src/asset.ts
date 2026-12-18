import { z } from "zod";
import { CONTRACT_VERSION, REVIEW_THRESHOLD, kind, language, platform, segment, slug, taggedBy, timeliness } from "./enums.ts";

const count = z.number().int().min(0);
const rate = z.number().min(0).max(1);
const text = z.string().min(1);

// Each metric the contract lists. All can be null because platforms differ in what they give.
const metrics = {
  views: count.nullable(),
  likes: count.nullable(),
  comments: count.nullable(),
  shares: count.nullable(),
  saves: count.nullable(),
  link_clicks: count.nullable(),
  watch_time_sec: count.nullable(),
  avg_completion: rate.nullable(),
  new_followers: count.nullable(),
  email_open_rate: rate.nullable(),
  email_click_rate: rate.nullable(),
};
const METRIC_KEYS = Object.keys(metrics) as (keyof typeof metrics)[];

const moment = z
  .strictObject({
    start_ms: count,
    end_ms: count,
    summary: text,
    topics: z.array(z.strictObject({ topic: text, confidence: z.number().min(0).max(1) })).max(2),
    clip_worthy: z.boolean(),
  })
  .refine((m) => m.end_ms > m.start_ms, { message: "end_ms must be after start_ms", path: ["end_ms"] });

const tagChange = z.strictObject({
  at: z.iso.datetime(),
  by: text,
  /** Null when the change was to the whole asset's tags, otherwise the start of the moment it was made on. */
  moment_start_ms: count.nullable(),
  from: z.array(slug),
  to: z.array(slug),
});
export type TagChange = z.infer<typeof tagChange>;

const snapshot = z.strictObject(metrics).partial().extend({ captured_at: z.iso.datetime() });

const AUDIO_VIDEO_KINDS = ["episode", "short", "highlight_video"];
const LINK_KINDS = ["post", "email_digest", "carousel"];

function duplicates(values: readonly string[]): string[] {
  return values.filter((value, index) => values.indexOf(value) !== index);
}

function build(extra: {
  rank_percentile: z.ZodType<number | null>;
  top_decile: z.ZodType<boolean | null>;
  tag_history: z.ZodType<TagChange[]>;
}) {
  return z
    .strictObject({
      contract_version: z.literal(CONTRACT_VERSION),
      record_type: z.literal("asset"),

      id: text,
      title: text,
      kind,
      show: slug.nullable(),
      episode_number: z.number().int().min(1).nullable(),
      language,
      platform,
      url: z.url(),
      published_at: z.iso.datetime(),
      parent_id: text.nullable(),
      text: z.string().nullable(),
      moments: z.array(moment),

      guest: text.nullable(),
      people_mentioned: z.array(text),
      companies_mentioned: z.array(text),

      topics: z.array(z.strictObject({ topic: slug, confidence: z.number().min(0).max(1) })).max(3),
      /** Which version of the tenant's topic list these tags were made against, so a split shows what needs re-tagging. */
      topic_list_version: z.number().int().min(1),
      /** Narrows `kind` and `platform`. Null, or a value from the tenant's sub-lists whose parent is this record's own value. */
      sub_kind: slug.nullable(),
      sub_platform: slug.nullable(),
      topic_suggestions: z.array(text),
      keywords: z.array(text).max(10),
      timeliness,
      missing_derivatives: z.array(kind),
      audience_segments: z.array(segment),
      tagged_by: taggedBy,
      /** The lowest confidence among `topics`. 0 for an agent that found no topic, 1 for a human tag. Derived, and checked. */
      tag_confidence: z.number().min(0).max(1),
      needs_review: z.boolean(),
      /** Changes a person made to the tags. Computed by the store, so an extractor writes []. */
      tag_history: extra.tag_history,

      ...metrics,
      metrics_updated_at: z.iso.datetime().nullable(),
      rank_percentile: extra.rank_percentile,
      top_decile: extra.top_decile,
      metric_snapshots: z.array(snapshot),
    })
    .superRefine((asset, ctx) => {
      const issue = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });

      const confidences = asset.topics.map((t) => t.confidence);
      const lowest = confidences.length > 0 ? Math.min(...confidences) : asset.tagged_by === "human" ? 1 : 0;
      if (asset.tag_confidence !== lowest) issue("tag_confidence", `must be the lowest topic confidence, ${lowest}`);
      const expectedReview = asset.tagged_by === "agent" && (asset.topics.length === 0 || lowest < REVIEW_THRESHOLD);
      if (asset.needs_review !== expectedReview) {
        issue("needs_review", `must be ${expectedReview} when tagged_by is ${asset.tagged_by} and the lowest topic confidence is ${lowest}`);
      }
      if (asset.tagged_by === "human" && confidences.some((c) => c !== 1)) issue("topics", "every human tag must have confidence 1");
      const repeatedTopics = duplicates(asset.topics.map((t) => t.topic));
      if (repeatedTopics.length > 0) issue("topics", `has duplicates: ${[...new Set(repeatedTopics)].join(", ")}`);

      if (asset.parent_id !== null && asset.missing_derivatives.length > 0) {
        issue("missing_derivatives", "only source assets (parent_id null) can list missing derivatives");
      }
      if (asset.parent_id === asset.id) issue("parent_id", "an asset cannot be its own parent");

      for (const key of ["people_mentioned", "companies_mentioned", "topic_suggestions", "keywords", "audience_segments", "missing_derivatives"] as const) {
        const repeated = duplicates(asset[key]);
        if (repeated.length > 0) issue(key, `has duplicates: ${[...new Set(repeated)].join(", ")}`);
      }
      for (const keyword of asset.keywords) {
        if (keyword !== keyword.toLowerCase()) issue("keywords", `"${keyword}" must be lowercase`);
      }

      if (asset.moments.length > 0 && !AUDIO_VIDEO_KINDS.includes(asset.kind)) {
        issue("moments", "only episode, short and highlight_video assets can have moments");
      }
      asset.moments.forEach((m, index) => {
        if (index > 0 && m.start_ms < asset.moments[index - 1]!.end_ms) {
          issue("moments", `moment ${index + 1} starts before the previous one ends, so moments must be in order and not overlap`);
        }
        const repeated = duplicates(m.topics.map((t) => t.topic));
        if (repeated.length > 0) issue("moments", `moment ${index + 1} has duplicate topics: ${repeated.join(", ")}`);
      });

      const hasMetric = METRIC_KEYS.some((key) => asset[key] !== null);
      if (hasMetric && asset.metrics_updated_at === null) issue("metrics_updated_at", "is required when any metric is set");

      if ((asset.email_open_rate !== null || asset.email_click_rate !== null) && asset.kind !== "email_digest") {
        issue("email_open_rate", "email rates only apply to email_digest assets");
      }
      if ((asset.watch_time_sec !== null || asset.avg_completion !== null) && !AUDIO_VIDEO_KINDS.includes(asset.kind)) {
        issue("watch_time_sec", "watch time and completion only apply to episode, short and highlight_video assets");
      }
      if (asset.link_clicks !== null && !LINK_KINDS.includes(asset.kind)) {
        issue("link_clicks", "link clicks only apply to post, email_digest and carousel assets");
      }

      if (asset.rank_percentile === null && asset.top_decile !== null) {
        issue("top_decile", "must be null when rank_percentile is null");
      }
      if (asset.rank_percentile !== null && asset.top_decile !== asset.rank_percentile >= 90) {
        issue("top_decile", "must be true exactly when rank_percentile is 90 or more");
      }
    });
}

/** What an extractor writes: the store computes the rank fields and the tag history, so they must be null and empty. */
export const ExtractedAssetSchema = build({ rank_percentile: z.null(), top_decile: z.null(), tag_history: z.array(tagChange).max(0) });

/** What the store holds: the same record with its computed rank fields and tag history filled in. */
export const StoredAssetSchema = build({
  rank_percentile: z.number().min(0).max(100).nullable(),
  top_decile: z.boolean().nullable(),
  tag_history: z.array(tagChange),
});

export type ExtractedAsset = z.infer<typeof ExtractedAssetSchema>;
export type StoredAsset = z.infer<typeof StoredAssetSchema>;
