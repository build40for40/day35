import { z } from "zod";
import { AudienceMemberSchema, type AudienceMember } from "./audience.ts";
import { ExtractedAssetSchema, type ExtractedAsset } from "./asset.ts";
import { CONTRACT_VERSION } from "./enums.ts";

export type Issue = { path: string; message: string };
export type ContractRecord = ExtractedAsset | AudienceMember;

export type Options = {
  /** The approved topic ids. When given, every asset topic must be one of them. Left out until the list exists. */
  topicIds?: ReadonlySet<string>;
  /** The tenant's show ids. When given, an asset's show must be one of them. */
  showIds?: ReadonlySet<string>;
  /** The tenant's relationship ids. When given, every audience member relationship must be one of them. */
  relationshipIds?: ReadonlySet<string>;
  /** Asset ids already in the store, so a derivative can point at a parent from an earlier run. */
  knownAssetIds?: ReadonlySet<string>;
};

export type Report = {
  ok: boolean;
  contractVersion: string;
  written: { asset: number; audience_member: number };
  invalid: { line: number; issues: Issue[] }[];
  crossRecord: { line: number; issues: Issue[] }[];
  needsReview: string[];
};

function toIssues(error: z.ZodError): Issue[] {
  return error.issues.map((issue) => ({ path: issue.path.join(".") || "(record)", message: issue.message }));
}

/** Check one record against the contract. Returns the typed record or the list of problems. */
export function validateRecord(input: unknown): { ok: true; record: ContractRecord } | { ok: false; issues: Issue[] } {
  const recordType = typeof input === "object" && input !== null ? (input as Record<string, unknown>).record_type : undefined;
  const schema = recordType === "asset" ? ExtractedAssetSchema : recordType === "audience_member" ? AudienceMemberSchema : undefined;
  if (!schema) {
    return { ok: false, issues: [{ path: "record_type", message: 'must be "asset" or "audience_member"' }] };
  }
  const result = schema.safeParse(input);
  return result.success ? { ok: true, record: result.data as ContractRecord } : { ok: false, issues: toIssues(result.error) };
}

/** Check a whole JSON Lines extraction: every record, then the rules that span records. */
export function validateJsonl(source: string, options: Options = {}): Report {
  const report: Report = {
    ok: true,
    contractVersion: CONTRACT_VERSION,
    written: { asset: 0, audience_member: 0 },
    invalid: [],
    crossRecord: [],
    needsReview: [],
  };

  const valid: { line: number; record: ContractRecord }[] = [];
  source.split("\n").forEach((raw, index) => {
    if (raw.trim() === "") return;
    const line = index + 1;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      report.invalid.push({ line, issues: [{ path: "(line)", message: "is not valid JSON" }] });
      return;
    }
    const result = validateRecord(parsed);
    if (result.ok) valid.push({ line, record: result.record });
    else report.invalid.push({ line, issues: result.issues });
  });

  const seen = new Set<string>();
  const assetIds = new Set<string>(options.knownAssetIds ?? []);
  for (const { record } of valid) if (record.record_type === "asset") assetIds.add(record.id);

  for (const { line, record } of valid) {
    const issues: Issue[] = [];
    const key = `${record.record_type}:${record.id}`;
    if (seen.has(key)) issues.push({ path: "id", message: `"${record.id}" appears more than once` });
    seen.add(key);

    if (record.record_type === "asset") {
      if (record.parent_id !== null && !assetIds.has(record.parent_id)) {
        issues.push({ path: "parent_id", message: `"${record.parent_id}" is not in this run or the store` });
      }
      if (options.topicIds) {
        const used = [...record.topics, ...record.moments.flatMap((m) => m.topics.map((t) => t.topic))];
        for (const topic of new Set(used)) {
          if (!options.topicIds.has(topic)) issues.push({ path: "topics", message: `"${topic}" is not in the approved topic list` });
        }
      }
      if (options.showIds && record.show !== null && !options.showIds.has(record.show)) {
        issues.push({ path: "show", message: `"${record.show}" is not one of this tenant's shows` });
      }
      if (record.needs_review) report.needsReview.push(record.id);
    }

    if (record.record_type === "audience_member" && options.relationshipIds) {
      for (const relationship of record.relationship_to_ovni) {
        if (!options.relationshipIds.has(relationship)) {
          issues.push({ path: "relationship_to_ovni", message: `"${relationship}" is not one of this tenant's relationships` });
        }
      }
    }

    if (issues.length > 0) report.crossRecord.push({ line, issues });
    else report.written[record.record_type] += 1;
  }

  report.ok = report.invalid.length === 0 && report.crossRecord.length === 0;
  return report;
}

/** A plain-text summary, in the shape the extraction agent's run report should take. */
export function formatReport(report: Report): string {
  const lines = [
    `Contract version ${report.contractVersion}: ${report.ok ? "OK" : "FAILED"}`,
    `Valid records: ${report.written.asset} assets, ${report.written.audience_member} audience members`,
    `Invalid records: ${report.invalid.length}`,
    `Cross-record problems: ${report.crossRecord.length}`,
    `Needs human review: ${report.needsReview.length}`,
  ];
  for (const { line, issues } of [...report.invalid, ...report.crossRecord]) {
    for (const issue of issues) lines.push(`  line ${line}: ${issue.path}: ${issue.message}`);
  }
  if (report.needsReview.length > 0) lines.push(`  review: ${report.needsReview.join(", ")}`);
  return lines.join("\n");
}
