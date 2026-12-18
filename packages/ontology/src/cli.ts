import { readFileSync } from "node:fs";
import { STARTER_RELATIONSHIPS, STARTER_SHOWS } from "./enums.ts";
import { STARTER_TOPIC_IDS, TopicSchema } from "./topics.ts";
import { formatReport, validateJsonl } from "./validate.ts";

// Usage: pnpm --filter @day35/ontology validate <records.jsonl> [--topics <file>|starter] [--shows a,b|starter] [--relationships a,b|starter]
// --topics takes a JSON file that is an array of ids or of topic records, or "starter" for OVNI's list.
// Exits 1 if anything fails, so CI and agents can rely on it.
const args = process.argv.slice(2);
const flagNames = ["--topics", "--shows", "--relationships"];
const flag = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const file = args.find((arg, index) => !arg.startsWith("--") && !flagNames.includes(args[index - 1] ?? ""));

if (!file) {
  console.error("Usage: validate <records.jsonl> [--topics <file>|starter] [--shows a,b|starter] [--relationships a,b|starter]");
  process.exit(2);
}

function topicIds(value: string): Set<string> {
  if (value === "starter") return new Set(STARTER_TOPIC_IDS);
  const list: unknown[] = JSON.parse(readFileSync(value, "utf8"));
  return new Set(list.map((item) => (typeof item === "string" ? item : TopicSchema.parse(item).id)));
}
const ids = (value: string, starter: readonly string[]) => new Set(value === "starter" ? starter : value.split(","));

const topics = flag("--topics");
const shows = flag("--shows");
const relationships = flag("--relationships");
const report = validateJsonl(readFileSync(file, "utf8"), {
  topicIds: topics ? topicIds(topics) : undefined,
  showIds: shows ? ids(shows, STARTER_SHOWS) : undefined,
  relationshipIds: relationships ? ids(relationships, STARTER_RELATIONSHIPS) : undefined,
});
console.log(formatReport(report));
process.exit(report.ok ? 0 : 1);
