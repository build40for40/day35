// Copies skills/noon-post/SKILL.md into src/mcp/playbook.ts, so the MCP server can serve it to Claude on the web
// and in scheduled tasks. Run `pnpm --filter api playbook` after editing the skill; a test fails while they differ.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const skill = readFileSync(fileURLToPath(new URL("../../../skills/noon-post/SKILL.md", import.meta.url)), "utf8");
const out = fileURLToPath(new URL("../src/mcp/playbook.ts", import.meta.url));
writeFileSync(
  out,
  "// Generated from skills/noon-post/SKILL.md by `pnpm --filter api playbook`. Don't edit by hand.\n" +
    `export const NOON_POST = ${JSON.stringify(skill)};\n`,
);
console.log(`Wrote ${skill.length} characters to src/mcp/playbook.ts`);
