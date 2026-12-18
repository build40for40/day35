import { describe, expect, it } from "vitest";
import {
  BROADNESS,
  ExtractedAssetSchema,
  StoredAssetSchema,
  SubKindListSchema,
  TopicListSchema,
  TopicProposalSchema,
  broadness,
  unsorted,
  validateJsonl,
  validateRecord,
  type ExtractedAsset,
  type Topic,
} from "../src/index.ts";
import { asset, jsonl, lp } from "./fixtures.ts";

const topic = (id: string, parent_id: string | null = null): Topic => ({ id, parent_id, label_en: id, label_fr: id, belongs: "Fake things.", not_belongs: null });
const tag = (name: string, confidence = 0.9) => ({ topic: name, confidence });
const moment = (index: number, ...tags: { topic: string; confidence: number }[]) => ({
  start_ms: index * 1000,
  end_ms: index * 1000 + 1000,
  summary: "A fake moment.",
  topics: tags,
  clip_worthy: false,
});
const episode = (id: string, moments: ReturnType<typeof moment>[], overrides: Record<string, unknown> = {}) =>
  ExtractedAssetSchema.parse(asset({ id, moments, topics: [tag("example_topic")], ...overrides })) as ExtractedAsset;

describe("topic hierarchy", () => {
  it("accepts a parent with a child, and nothing deeper than two levels", () => {
    expect(TopicListSchema.safeParse([topic("fundraising"), topic("seed_rounds", "fundraising")]).success).toBe(true);
    const deep = TopicListSchema.safeParse([topic("a"), topic("b", "a"), topic("c", "b")]);
    expect(deep.success).toBe(false);
    expect(JSON.stringify(deep.error?.issues)).toContain("two levels");
  });

  it("rejects a parent that is not in the list and a topic that is its own parent", () => {
    expect(TopicListSchema.safeParse([topic("a", "missing")]).success).toBe(false);
    expect(TopicListSchema.safeParse([topic("a", "a")]).success).toBe(false);
  });
});

describe("per topic confidence", () => {
  it("needs a topic confidence on every tag, and keeps tag_confidence as the lowest", () => {
    const two = asset({ topics: [tag("a", 0.9), tag("b", 0.5)], tag_confidence: 0.5, needs_review: true });
    expect(validateRecord(two).ok).toBe(true);
    const wrong = validateRecord(asset({ topics: [tag("a", 0.9), tag("b", 0.5)], tag_confidence: 0.9, needs_review: false }));
    expect(wrong.ok).toBe(false);
  });

  it("flags an agent that found no topic for review, but not a human", () => {
    expect(validateRecord(asset({ topics: [], tag_confidence: 0, needs_review: true })).ok).toBe(true);
    expect(validateRecord(asset({ topics: [], tag_confidence: 0, needs_review: false })).ok).toBe(false);
    expect(validateRecord(asset({ tagged_by: "human", topics: [], tag_confidence: 1, needs_review: false })).ok).toBe(true);
  });

  it("rejects the same topic twice", () => {
    expect(validateRecord(asset({ topics: [tag("a"), tag("a")] })).ok).toBe(false);
  });
});

describe("topic list version", () => {
  it("is required, and the report lists assets tagged against an older list", () => {
    expect(validateRecord(asset({ topic_list_version: undefined })).ok).toBe(false);
    const old = asset({ id: "yt:old", topic_list_version: 1 });
    const current = asset({ id: "yt:new", topic_list_version: 2 });
    const report = validateJsonl(jsonl(old, current), { topicListVersion: 2 });
    expect(report.ok).toBe(true);
    expect(report.needsRetag).toEqual(["yt:old"]);
  });

  it("rejects a version newer than the tenant's list", () => {
    expect(validateJsonl(jsonl(asset({ topic_list_version: 3 })), { topicListVersion: 2 }).ok).toBe(false);
  });
});

describe("tag history", () => {
  const change = { at: "2026-12-18T10:00:00Z", by: "example_reviewer", moment_start_ms: null, from: ["a"], to: ["b"] };
  it("is empty from an extractor and filled in by the store", () => {
    expect(validateRecord(asset({ tag_history: [change] })).ok).toBe(false);
    expect(StoredAssetSchema.safeParse(asset({ tag_history: [change] })).success).toBe(true);
  });
});

describe("sub-values", () => {
  const subKinds = new Map([["interview", "episode"]]);
  it("accepts a sub-list whose parents are values of the fixed list", () => {
    expect(SubKindListSchema.safeParse([{ id: "interview", parent: "episode", label: "Interview" }]).success).toBe(true);
    expect(SubKindListSchema.safeParse([{ id: "interview", parent: "not_a_kind", label: "Interview" }]).success).toBe(false);
  });

  it("checks a sub value is in the tenant's list and sits under the record's own value", () => {
    expect(validateJsonl(jsonl(asset({ sub_kind: "interview" })), { subKinds }).ok).toBe(true);
    expect(validateJsonl(jsonl(asset({ sub_kind: "unknown_one" })), { subKinds }).ok).toBe(false);
    const wrongParent = validateJsonl(jsonl(asset({ kind: "short", parent_id: null, missing_derivatives: [], watch_time_sec: null, avg_completion: null, sub_kind: "interview" })), { subKinds });
    expect(JSON.stringify(wrongParent.crossRecord)).toContain("belongs under");
  });

  it("covers audience segments too", () => {
    const subSegments = new Map([["angel_lp", "lp"]]);
    expect(validateJsonl(jsonl(lp({ sub_segment: "angel_lp" })), { subSegments }).ok).toBe(true);
    expect(validateJsonl(jsonl(lp({ sub_segment: "other" })), { subSegments }).ok).toBe(false);
  });
});

describe("topic proposal", () => {
  const proposal = {
    contract_version: "0.4",
    record_type: "topic_proposal",
    id: "split_example_topic",
    parent_topic: "example_topic",
    children: [
      { id: "child_one", label_en: "One", label_fr: "Un", belongs: "Fake things.", not_belongs: null, example_asset_ids: ["yt:a"] },
      { id: "child_two", label_en: "Two", label_fr: "Deux", belongs: "Other fake things.", not_belongs: null, example_asset_ids: ["yt:b"] },
    ],
    reasons: ["reach", "hesitation"],
    item_count: BROADNESS.minSubtagItems,
    asset_count: BROADNESS.minSubtagAssets,
    status: "proposed",
    proposed_at: "2026-12-18T10:00:00Z",
    decided_at: null,
    decided_by: null,
  };
  it("accepts a proposal a person has not decided yet", () => {
    expect(TopicProposalSchema.safeParse(proposal).success).toBe(true);
  });
  it("needs a decider and a time exactly when it is decided", () => {
    expect(TopicProposalSchema.safeParse({ ...proposal, status: "approved" }).success).toBe(false);
    expect(TopicProposalSchema.safeParse({ ...proposal, status: "approved", decided_at: "2026-12-18T11:00:00Z", decided_by: "example_reviewer" }).success).toBe(true);
    expect(TopicProposalSchema.safeParse({ ...proposal, decided_by: "example_reviewer" }).success).toBe(false);
  });
  it("needs at least two children and enough evidence for a sub-tag", () => {
    expect(TopicProposalSchema.safeParse({ ...proposal, children: [proposal.children[0]] }).success).toBe(false);
    expect(TopicProposalSchema.safeParse({ ...proposal, item_count: 2 }).success).toBe(false);
    expect(TopicProposalSchema.safeParse({ ...proposal, asset_count: 1 }).success).toBe(false);
  });
});

describe("broadness", () => {
  const topics = [topic("big"), topic("small"), topic("example_topic")];

  it("flags a topic that is everywhere and hesitant, and leaves a focused one alone", () => {
    const assets = [1, 2, 3, 4].map((n) =>
      episode(`yt:e${n}`, [moment(0, tag("big", 0.5)), moment(1, tag("big", 0.5)), moment(2, tag("small", 0.9)), moment(3), moment(4)], { topics: [tag("big", 0.5)], tag_confidence: 0.5, needs_review: true }),
    );
    const report = broadness(assets, topics);
    const big = report.rows.find((row) => row.topic === "big")!;
    expect(big.tests).toEqual(["reach", "hesitation"]);
    expect(big.flagged).toBe(true);
    expect(report.rows.find((row) => row.topic === "small")!.flagged).toBe(false);
  });

  it("counts a failed mixed test, and one failing test alone is not enough", () => {
    const assets = [1, 2].map((n) => episode(`yt:e${n}`, [moment(0, tag("big")), moment(1), moment(2), moment(3), moment(4), moment(5), moment(6)]));
    const alone = broadness(assets, topics).rows.find((row) => row.topic === "big")!;
    expect(alone.tests).toEqual(["reach"]);
    expect(alone.flagged).toBe(false);
    expect(broadness(assets, topics, new Set(["big"])).rows.find((row) => row.topic === "big")!.flagged).toBe(true);
  });

  it("counts topics a person removed as overrides", () => {
    const stored = StoredAssetSchema.parse(
      asset({ moments: [moment(0, tag("small")), moment(1), moment(2), moment(3), moment(4), moment(5), moment(6), moment(7)], tag_history: [{ at: "2026-12-18T10:00:00Z", by: "example_reviewer", moment_start_ms: 0, from: ["small"], to: [] }] }),
    );
    const small = broadness([stored], topics).rows.find((row) => row.topic === "small")!;
    expect(small.overrideShare).toBe(0.5);
    expect(small.tests).toContain("overrides");
  });

  it("only tests top-level topics, and lists topics used too rarely", () => {
    const report = broadness([episode("yt:e1", [moment(0, tag("big"))])], [topic("big"), topic("kid", "big")]);
    expect(report.rows.map((row) => row.topic)).toEqual(["big"]);
    expect(report.tooNarrow).toEqual(["big"]);
  });
});

describe("unsorted", () => {
  it("lists items tagged only with a parent that now has sub-topics", () => {
    const topics = [topic("fundraising"), topic("seed_rounds", "fundraising")];
    const assets = [
      episode("yt:a", [moment(0, tag("fundraising")), moment(1, tag("fundraising"), tag("seed_rounds"))], { topics: [tag("seed_rounds")] }),
    ];
    expect(unsorted(assets, topics)).toEqual([{ assetId: "yt:a", momentStartMs: 0, parent: "fundraising" }]);
  });
});
