import { describe, expect, it } from "vitest";
import { StoredAssetSchema, validateRecord } from "../src/index.ts";
import { asset } from "./fixtures.ts";

function messages(input: unknown): string[] {
  const result = validateRecord(input);
  return result.ok ? [] : result.issues.map((issue) => `${issue.path}: ${issue.message}`);
}

describe("asset records", () => {
  it("accepts a valid asset", () => {
    expect(validateRecord(asset()).ok).toBe(true);
  });

  it("rejects keys the contract does not list, such as an email address", () => {
    expect(messages(asset({ contact_email: "someone@example.com" })).join()).toContain("contact_email");
  });

  it("rejects a missing key, because every key must be present", () => {
    const { language: _language, ...rest } = asset();
    expect(messages(rest).join()).toContain("language");
  });

  it("rejects null for a required key", () => {
    expect(messages(asset({ title: null })).join()).toContain("title");
  });

  it("rejects values outside an enum", () => {
    expect(messages(asset({ platform: "myspace" })).join()).toContain("platform");
  });

  it("requires ISO datetimes in UTC", () => {
    expect(messages(asset({ published_at: "17 Dec 2026" })).join()).toContain("published_at");
  });

  it("keeps rates between 0 and 1", () => {
    expect(messages(asset({ avg_completion: 42 })).join()).toContain("avg_completion");
  });

  it("allows at most three topics", () => {
    expect(messages(asset({ topics: ["a", "b", "c", "d"].map((topic) => ({ topic, confidence: 0.9 })) })).join()).toContain("topics");
  });

  it("rejects duplicate entries and uppercase keywords", () => {
    expect(messages(asset({ people_mentioned: ["A B", "A B"] })).join()).toContain("duplicates");
    expect(messages(asset({ keywords: ["Quantum"] })).join()).toContain("lowercase");
  });

  describe("tagging", () => {
    it("flags a low confidence agent tag for review", () => {
      expect(validateRecord(asset({ topics: [{ topic: "example_topic", confidence: 0.5 }], tag_confidence: 0.5, needs_review: true })).ok).toBe(true);
      expect(messages(asset({ topics: [{ topic: "example_topic", confidence: 0.5 }], tag_confidence: 0.5, needs_review: false })).join()).toContain("needs_review");
    });

    it("does not flag a confident agent tag", () => {
      expect(messages(asset({ tag_confidence: 0.95, needs_review: true })).join()).toContain("needs_review");
    });

    it("requires a human tag to have confidence 1", () => {
      expect(validateRecord(asset({ tagged_by: "human", topics: [{ topic: "example_topic", confidence: 1 }], tag_confidence: 1 })).ok).toBe(true);
      expect(messages(asset({ tagged_by: "human", topics: [{ topic: "example_topic", confidence: 0.8 }], tag_confidence: 0.8 })).join()).toContain("confidence 1");
    });
  });

  describe("derivatives", () => {
    it("only lets source assets list missing derivatives", () => {
      expect(messages(asset({ parent_id: "yt:other", missing_derivatives: ["short"] })).join()).toContain("missing_derivatives");
      expect(validateRecord(asset({ kind: "short", parent_id: "yt:other", missing_derivatives: [], watch_time_sec: null, avg_completion: null })).ok).toBe(true);
    });

    it("does not let an asset be its own parent", () => {
      expect(messages(asset({ parent_id: "yt:fake-episode-1", missing_derivatives: [] })).join()).toContain("own parent");
    });
  });

  describe("analytics", () => {
    it("requires a refresh time when any metric is set", () => {
      expect(messages(asset({ metrics_updated_at: null })).join()).toContain("metrics_updated_at");
    });

    it("allows no refresh time when every metric is null", () => {
      const empty = { views: null, watch_time_sec: null, avg_completion: null, metrics_updated_at: null };
      expect(validateRecord(asset(empty)).ok).toBe(true);
    });

    it("keeps metrics to the kinds they apply to", () => {
      expect(messages(asset({ email_open_rate: 0.4 })).join()).toContain("email_digest");
      expect(messages(asset({ kind: "pdf", watch_time_sec: 10, avg_completion: null })).join()).toContain("watch time");
      expect(messages(asset({ link_clicks: 5 })).join()).toContain("link clicks");
    });

    it("leaves the rank fields to the store", () => {
      expect(messages(asset({ rank_percentile: 95, top_decile: true })).length).toBeGreaterThan(0);
    });

    it("keeps top_decile consistent with the percentile in the store", () => {
      expect(StoredAssetSchema.safeParse(asset({ rank_percentile: 95, top_decile: true })).success).toBe(true);
      expect(StoredAssetSchema.safeParse(asset({ rank_percentile: 95, top_decile: false })).success).toBe(false);
      expect(StoredAssetSchema.safeParse(asset({ rank_percentile: 40, top_decile: true })).success).toBe(false);
    });

    it("checks snapshots", () => {
      expect(validateRecord(asset({ metric_snapshots: [{ captured_at: "2026-12-17T10:00:00Z", views: 500 }] })).ok).toBe(true);
      expect(validateRecord(asset({ metric_snapshots: [{ views: 500 }] })).ok).toBe(false);
    });
  });

  describe("moments", () => {
    const m = (start_ms: number, end_ms: number, topic = "fundraising", confidence = 0.8) => ({
      start_ms,
      end_ms,
      summary: "A fake moment.",
      topics: [{ topic, confidence }],
      clip_worthy: false,
    });

    it("accepts ordered moments on an episode", () => {
      expect(validateRecord(asset({ moments: [m(0, 60000), m(60000, 150000)] })).ok).toBe(true);
    });

    it("rejects moments that overlap or run backwards", () => {
      expect(validateRecord(asset({ moments: [m(0, 60000), m(30000, 90000)] })).ok).toBe(false);
      expect(validateRecord(asset({ moments: [m(60000, 60000)] })).ok).toBe(false);
    });

    it("allows at most two topics a moment, from distinct values", () => {
      const three = { ...m(0, 1000), topics: ["a", "b", "c"].map((topic) => ({ topic, confidence: 0.9 })) };
      expect(validateRecord(asset({ moments: [three] })).ok).toBe(false);
      const twice = { ...m(0, 1000), topics: [{ topic: "a", confidence: 0.9 }, { topic: "a", confidence: 0.9 }] };
      expect(validateRecord(asset({ moments: [twice] })).ok).toBe(false);
    });

    it("only allows moments on audio and video kinds", () => {
      expect(validateRecord(asset({ kind: "post", moments: [m(0, 1000)] })).ok).toBe(false);
    });
  });
});
