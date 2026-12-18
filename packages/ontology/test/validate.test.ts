import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildJsonSchemas, formatReport, validateJsonl, validateRecord } from "../src/index.ts";
import { asset, jsonl, lp } from "./fixtures.ts";

describe("validateRecord", () => {
  it("rejects a record without a known record_type", () => {
    expect(validateRecord({ id: "x" }).ok).toBe(false);
    expect(validateRecord(null).ok).toBe(false);
  });

  it("rejects another contract version", () => {
    expect(validateRecord(asset({ contract_version: "0.1" })).ok).toBe(false);
  });
});

describe("validateJsonl", () => {
  it("passes a clean run and counts each record type", () => {
    const report = validateJsonl(jsonl(asset(), lp()));
    expect(report.ok).toBe(true);
    expect(report.written).toEqual({ asset: 1, audience_member: 1 });
  });

  it("ignores blank lines and reports the line number of bad JSON", () => {
    const report = validateJsonl(`${jsonl(asset())}\n\nnot json\n`);
    expect(report.ok).toBe(false);
    expect(report.invalid).toEqual([{ line: 3, issues: [{ path: "(line)", message: "is not valid JSON" }] }]);
  });

  it("flags a duplicate id", () => {
    const report = validateJsonl(jsonl(asset(), asset()));
    expect(report.ok).toBe(false);
    expect(report.crossRecord[0]?.issues[0]?.message).toContain("more than once");
  });

  it("allows the same id across record types", () => {
    expect(validateJsonl(jsonl(asset({ id: "same" }), lp({ id: "same" }))).ok).toBe(true);
  });

  it("flags a derivative whose parent is missing, unless the store already has it", () => {
    const short = asset({ id: "yt:short-1", kind: "short", parent_id: "yt:gone", missing_derivatives: [], watch_time_sec: null, avg_completion: null });
    expect(validateJsonl(jsonl(short)).ok).toBe(false);
    expect(validateJsonl(jsonl(short), { knownAssetIds: new Set(["yt:gone"]) }).ok).toBe(true);
    expect(validateJsonl(jsonl(asset(), { ...short, parent_id: "yt:fake-episode-1" })).ok).toBe(true);
  });

  it("checks topics against the tenant's list when given one", () => {
    const report = validateJsonl(jsonl(asset({ topics: [{ topic: "not_approved", confidence: 0.9 }] })), { topicIds: new Set(["example_topic"]) });
    expect(report.ok).toBe(false);
    expect(validateJsonl(jsonl(asset()), { topicIds: new Set(["example_topic"]) }).ok).toBe(true);
  });

  it("lists assets that need a human review", () => {
    const report = validateJsonl(jsonl(asset({ topics: [{ topic: "example_topic", confidence: 0.4 }], tag_confidence: 0.4, needs_review: true })));
    expect(report.ok).toBe(true);
    expect(report.needsReview).toEqual(["yt:fake-episode-1"]);
  });

  it("writes a plain-text report with the failing line", () => {
    const text = formatReport(validateJsonl(jsonl(asset({ platform: "myspace" }))));
    expect(text).toContain("FAILED");
    expect(text).toContain("line 1: platform");
  });
});

describe("JSON Schema files", () => {
  it("are up to date with the Zod schemas (run `pnpm --filter @day35/ontology schema`)", () => {
    for (const [name, json] of Object.entries(buildJsonSchemas())) {
      const path = fileURLToPath(new URL(`../schema/${name}.schema.json`, import.meta.url));
      expect(readFileSync(path, "utf8"), `${name} schema is out of date`).toBe(json);
    }
  });

  it("checks moment topics, shows and relationships against the tenant's lists", () => {
    const moment = { start_ms: 0, end_ms: 1000, summary: "A fake moment.", topics: [{ topic: "nope", confidence: 0.9 }], clip_worthy: false };
    const report = validateJsonl(jsonl(asset({ moments: [moment], show: "other_show" }), lp({ relationship_to_tenant: ["stranger"] })), {
      topicIds: new Set(["example_topic"]),
      showIds: new Set(["example_show"]),
      relationshipIds: new Set(["lp"]),
    });
    const text = formatReport(report);
    expect(text).toContain('"nope" is not in the approved topic list');
    expect(text).toContain('"other_show" is not one of this tenant\'s shows');
    expect(text).toContain('"stranger" is not one of this tenant\'s relationships');
  });
});
