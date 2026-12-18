import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { z } from "zod";
import { ExtractedAssetSchema } from "./asset.ts";
import { formatBroadness, broadness, unsorted } from "./hierarchy.ts";
import {
  RelationshipListSchema,
  ShowListSchema,
  SubKindListSchema,
  SubPlatformListSchema,
  SubSegmentListSchema,
  TopicListSchema,
  listIds,
  type SubValue,
  type Topic,
} from "./tenant.ts";
import { formatReport, validateJsonl } from "./validate.ts";

// Usage: pnpm --filter @day35/ontology validate <records.jsonl> [--topics <file>] [--shows <file>] [--relationships <file>]
//          [--sub-kinds <file>] [--sub-platforms <file>] [--sub-segments <file>] [--topic-version <n>] [--broadness]
// Each list flag takes one of a tenant's list files, such as seeds/<tenant>/topics.json.
// --topic-version reports assets tagged against an older topic list. --broadness (needs --topics) reports which topics are too broad
// and which items are still to sort after a split.
// Paths are relative to where pnpm was run (INIT_CWD), not the package folder.
// Exits 1 if any record fails and 2 if the arguments or a list file are wrong, so CI and agents can rely on it.
const usage =
  "Usage: validate <records.jsonl> [--topics <file>] [--shows <file>] [--relationships <file>] [--sub-kinds <file>] [--sub-platforms <file>] [--sub-segments <file>] [--topic-version <n>] [--broadness]";
const lists = {
  "--topics": TopicListSchema,
  "--shows": ShowListSchema,
  "--relationships": RelationshipListSchema,
  "--sub-kinds": SubKindListSchema,
  "--sub-platforms": SubPlatformListSchema,
  "--sub-segments": SubSegmentListSchema,
};
const valued = new Set<string>([...Object.keys(lists), "--topic-version"]);
const args = process.argv.slice(2);
const read = (path: string) => readFileSync(resolve(process.env.INIT_CWD ?? process.cwd(), path), "utf8");
const flag = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const file = args.find((arg, index) => !arg.startsWith("--") && !valued.has(args[index - 1] ?? ""));

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

if (!file) fail(usage);
const unknown = args.filter((arg) => arg.startsWith("--") && !valued.has(arg) && arg !== "--broadness");
if (unknown.length > 0) fail(`Unknown option ${unknown.join(", ")}\n${usage}`);

function load<T extends { id: string }>(name: keyof typeof lists): T[] | undefined {
  const path = flag(name);
  if (path === undefined) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(read(path));
  } catch (error) {
    fail(`${name} ${path}: ${(error as Error).message}`);
  }
  const result = (lists[name] as unknown as z.ZodType<T[]>).safeParse(json);
  if (!result.success) {
    fail(`${name} ${path} is not a valid list:\n${result.error.issues.map((issue) => `  ${issue.path.join(".") || "(list)"}: ${issue.message}`).join("\n")}`);
  }
  return result.data;
}
const ids = (name: keyof typeof lists) => {
  const list = load(name);
  return list && listIds(list);
};
const subs = (name: keyof typeof lists) => {
  const list = load<SubValue & { id: string }>(name);
  return list && new Map(list.map((sub) => [sub.id, sub.parent]));
};

const topics = load<Topic>("--topics");
const version = flag("--topic-version");
if (version !== undefined && !/^[1-9][0-9]*$/.test(version)) fail(`--topic-version must be a whole number from 1, not "${version}"`);

const source = read(file);
const report = validateJsonl(source, {
  topicIds: topics && listIds(topics),
  showIds: ids("--shows"),
  relationshipIds: ids("--relationships"),
  subKinds: subs("--sub-kinds"),
  subPlatforms: subs("--sub-platforms"),
  subSegments: subs("--sub-segments"),
  topicListVersion: version === undefined ? undefined : Number(version),
});
console.log(formatReport(report));

if (args.includes("--broadness")) {
  if (!topics) fail("--broadness needs --topics <file>");
  const assets = source
    .split("\n")
    .filter((line) => line.trim() !== "")
    .flatMap((line) => {
      const parsed = ExtractedAssetSchema.safeParse(JSON.parse(line));
      return parsed.success ? [parsed.data] : [];
    });
  console.log(`\n${formatBroadness(broadness(assets, topics))}`);
  const todo = unsorted(assets, topics);
  if (todo.length > 0) console.log(`\nStill to sort into a sub-topic: ${todo.length} tags on a parent that now has sub-topics`);
}
process.exit(report.ok ? 0 : 1);
