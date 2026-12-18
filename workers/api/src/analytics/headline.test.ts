import { ExtractedAssetSchema, kind } from "@day35/ontology";
import { describe, expect, it } from "vitest";
import { HEADLINE, headlineFor, otherMetricKeys } from "./headline.ts";
import { cleanMetrics, METRIC_KEYS, validMetric } from "./metrics.ts";

describe("headline mapping", () => {
  it("covers every kind in the contract, with two distinct contract metrics each", () => {
    expect(Object.keys(HEADLINE).sort()).toEqual([...kind.options].sort());
    for (const metrics of Object.values(HEADLINE)) {
      expect(new Set(metrics).size).toBe(2);
      for (const metric of metrics) expect(METRIC_KEYS).toContain(metric);
    }
  });

  it("matches the contract's metric list", () => {
    const keys = Object.keys(ExtractedAssetSchema.shape);
    for (const metric of METRIC_KEYS) expect(keys).toContain(metric);
  });

  it("falls back for an unknown kind and lists the other metrics", () => {
    expect(headlineFor("podcast_teaser")).toEqual(HEADLINE.other);
    expect(otherMetricKeys("email_digest")).not.toContain("email_open_rate");
    expect(otherMetricKeys("episode")).toContain("likes");
  });
});

describe("metric cleaning", () => {
  it("accepts whole counts and 0 to 1 rates, and drops everything else", () => {
    expect(validMetric("views", 0)).toBe(true);
    expect(validMetric("views", 1.5)).toBe(false);
    expect(validMetric("views", -1)).toBe(false);
    expect(validMetric("avg_completion", 0.42)).toBe(true);
    expect(validMetric("avg_completion", 42)).toBe(false);
    expect(cleanMetrics({ views: 12, likes: Number.NaN, comments: null, email_open_rate: 2 })).toEqual({ views: 12 });
  });
});
