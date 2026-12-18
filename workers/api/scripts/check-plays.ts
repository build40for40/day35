// Runs the plays checks on a saved run: `pnpm --filter api check-plays <run.json>`. Exits 1 on any `fix`.
// See skills/morning-plays/evals/README.md.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { checkRun } from "../src/plays/checks.ts";
import { newRun } from "../src/plays/schema.ts";

const file = process.argv[2];
if (!file) {
  console.error("Usage: pnpm --filter api check-plays <run.json>");
  process.exit(2);
}

const path = resolve(process.env.INIT_CWD ?? process.cwd(), file);
const parsed = newRun.safeParse(JSON.parse(readFileSync(path, "utf8")));
if (!parsed.success) {
  console.error("Not a valid run:", JSON.stringify(parsed.error.issues, null, 2));
  process.exit(1);
}

const checks = checkRun(parsed.data);
for (const c of checks) {
  const where = `play ${c.play + 1}${c.action === undefined ? "" : `, action ${c.action + 1}`}`;
  console.log(`${c.level === "fix" ? "✗" : "?"} ${c.rule} (${where}): ${c.message}`);
}
const fixes = checks.filter((c) => c.level === "fix").length;
console.log(fixes ? `${fixes} to fix.` : checks.length ? "Nothing to fix, a few to consider." : "All clear.");
process.exit(fixes ? 1 : 0);
