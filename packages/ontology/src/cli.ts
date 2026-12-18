import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { z } from "zod";
import { RelationshipListSchema, ShowListSchema, TopicListSchema, listIds } from "./tenant.ts";
import { formatReport, validateJsonl } from "./validate.ts";

// Usage: pnpm --filter @day35/ontology validate <records.jsonl> [--topics <file>] [--shows <file>] [--relationships <file>]
// Each flag takes one of a tenant's list files, such as seeds/<tenant>/topics.json.
// Paths are relative to where pnpm was run (INIT_CWD), not the package folder.
// Exits 1 if any record fails and 2 if the arguments or a list file are wrong, so CI and agents can rely on it.
const usage = "Usage: validate <records.jsonl> [--topics <file>] [--shows <file>] [--relationships <file>]";
const lists = { "--topics": TopicListSchema, "--shows": ShowListSchema, "--relationships": RelationshipListSchema };
const args = process.argv.slice(2);
const read = (path: string) => readFileSync(resolve(process.env.INIT_CWD ?? process.cwd(), path), "utf8");
const flag = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const file = args.find((arg, index) => !arg.startsWith("--") && !(args[index - 1] ?? "").startsWith("--"));

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

if (!file) fail(usage);

function ids(name: keyof typeof lists): Set<string> | undefined {
  const path = flag(name);
  if (path === undefined) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(read(path));
  } catch (error) {
    fail(`${name} ${path}: ${(error as Error).message}`);
  }
  const result = (lists[name] as z.ZodType<{ id: string }[]>).safeParse(json);
  if (!result.success) {
    fail(`${name} ${path} is not a valid list:\n${result.error.issues.map((issue) => `  ${issue.path.join(".") || "(list)"}: ${issue.message}`).join("\n")}`);
  }
  return listIds(result.data);
}

const report = validateJsonl(read(file), {
  topicIds: ids("--topics"),
  showIds: ids("--shows"),
  relationshipIds: ids("--relationships"),
});
console.log(formatReport(report));
process.exit(report.ok ? 0 : 1);
