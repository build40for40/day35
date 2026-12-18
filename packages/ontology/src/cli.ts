import { readFileSync } from "node:fs";
import { formatReport, validateJsonl } from "./validate.ts";

// Usage: pnpm --filter @day35/ontology validate <records.jsonl> [--topics <topics.json>]
// topics.json is an array of approved topic ids. Exits 1 if anything fails, so CI and agents can rely on it.
const args = process.argv.slice(2);
const topicsFlag = args.indexOf("--topics");
const topicsPath = topicsFlag >= 0 ? args[topicsFlag + 1] : undefined;
const file = args.find((arg, index) => !arg.startsWith("--") && (topicsFlag < 0 || index !== topicsFlag + 1));

if (!file) {
  console.error("Usage: validate <records.jsonl> [--topics <topics.json>]");
  process.exit(2);
}

const topicIds = topicsPath ? new Set<string>(JSON.parse(readFileSync(topicsPath, "utf8"))) : undefined;
const report = validateJsonl(readFileSync(file, "utf8"), { topicIds });
console.log(formatReport(report));
process.exit(report.ok ? 0 : 1);
