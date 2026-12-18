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

const snapshot = z.strictObject(metrics).partial().extend({ captured_at: z.iso.datetime() });

const AUDIO_VIDEO_KINDS = ["episode", "short", "highlight_video"];
const LINK_KINDS = ["post", "email_digest", "carousel"];

function duplicates(values: readonly string[]): string[] {
  return values.filter((value, index) => values.indexOf(value) !== index);
}

function build(rank: { rank_percentile: z.ZodType<number | null>; top_decile: z.ZodType<boolean | null> }) {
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

      topics: z.array(text).max(3),
      topic_suggestions: z.array(text),
      keywords: z.array(text).max(10),
      timeliness,
      missing_derivatives: z.array(kind),
      audience_segments: z.array(segment),
      tagged_by: taggedBy,
      tag_confidence: z.number().min(0).max(1),
      needs_review: z.boolean(),

      ...metrics,
      metrics_updated_at: z.iso.datetime().nullable(),
      rank_percentile: rank.rank_percentile,
      top_decile: rank.top_decile,
      metric_snapshots: z.array(snapshot),
    })
    .superRefine((asset, ctx) => {
      const issue = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });

      const expectedReview = asset.tagged_by === "agent" && asset.tag_confidence < REVIEW_THRESHOLD;
      if (asset.needs_review !== expectedReview) {
        issue("needs_review", `must be ${expectedReview} when tagged_by is ${asset.tagged_by} and tag_confidence is ${asset.tag_confidence}`);
      }
      if (asset.tagged_by === "human" && asset.tag_confidence !== 1) issue("tag_confidence", "must be 1 for human tags");

      if (asset.parent_id !== null && asset.missing_derivatives.length > 0) {
        issue("missing_derivatives", "only source assets (parent_id null) can list missing derivatives");
      }
      if (asset.parent_id === asset.id) issue("parent_id", "an asset cannot be its own parent");

      for (const key of ["people_mentioned", "companies_mentioned", "topics", "topic_suggestions", "keywords", "audience_segments", "missing_derivatives"] as const) {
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

/** What an extractor writes: the store computes the rank fields, so they must be null. */
export const ExtractedAssetSchema = build({ rank_percentile: z.null(), top_decile: z.null() });

/** What the store holds: the same record with its computed rank fields filled in. */
export const StoredAssetSchema = build({
  rank_percentile: z.number().min(0).max(100).nullable(),
  top_decile: z.boolean().nullable(),
});

export type ExtractedAsset = z.infer<typeof ExtractedAssetSchema>;
export type StoredAsset = z.infer<typeof StoredAssetSchema>;
