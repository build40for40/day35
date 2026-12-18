import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildBrief } from "./brief.ts";
import { TopicListSchema } from "./tenant.ts";

// Usage: pnpm --filter @day35/ontology brief --tenant <name> --about <text> --topics <file> [--version <n>] [--transcript-note <text>] [--asset-prefix <prefix>]
// --asset-prefix splits one list into two facets: topics starting with it are asset topics, the rest are segment topics.
// Prints a tagging brief for an agent to read before tagging transcripts, built from a tenant's topic list.
// Paths are relative to where pnpm was run (INIT_CWD). Exits 2 if the arguments or the list are wrong.
const usage = "Usage: brief --tenant <name> --about <text> --topics <file> [--version <n>] [--transcript-note <text>] [--asset-prefix <prefix>]";
const args = process.argv.slice(2);
const flag = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

const known = new Set(["--tenant", "--about", "--topics", "--version", "--transcript-note", "--asset-prefix"]);
const unknown = args.filter((arg) => arg.startsWith("--") && !known.has(arg));
if (unknown.length > 0) fail(`Unknown option ${unknown.join(", ")}\n${usage}`);
const tenant = flag("--tenant");
const about = flag("--about");
const path = flag("--topics");
if (!tenant || !about || !path) fail(usage);
const version = flag("--version") ?? "1";
if (!/^[1-9][0-9]*$/.test(version)) fail(`--version must be a whole number from 1, not "${version}"`);

let json: unknown;
try {
  json = JSON.parse(readFileSync(resolve(process.env.INIT_CWD ?? process.cwd(), path), "utf8"));
} catch (error) {
  fail(`--topics ${path}: ${(error as Error).message}`);
}
const parsed = TopicListSchema.safeParse(json);
if (!parsed.success) {
  fail(`--topics ${path} is not a valid list:\n${parsed.error.issues.map((issue) => `  ${issue.path.join(".") || "(list)"}: ${issue.message}`).join("\n")}`);
}
console.log(buildBrief({ tenant, about, transcriptNote: flag("--transcript-note"), topics: parsed.data, topicListVersion: Number(version), assetPrefix: flag("--asset-prefix") }));
