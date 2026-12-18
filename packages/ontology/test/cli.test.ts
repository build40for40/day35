import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { asset, jsonl } from "./fixtures.ts";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "ontology-cli-"));

function run(records: string, ...extra: string[]) {
  const file = join(dir, `${Math.random().toString(36).slice(2)}.jsonl`);
  writeFileSync(file, records);
  const result = spawnSync("node", [cli, file, ...extra], { encoding: "utf8" });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

describe("validate CLI", () => {
  it("exits 0 and reports OK for a clean file", () => {
    const { code, out } = run(jsonl(asset()));
    expect(code).toBe(0);
    expect(out).toContain("OK");
  });

  it("exits 1 and names the failing line for a bad file", () => {
    const { code, out } = run(jsonl(asset({ platform: "myspace" })));
    expect(code).toBe(1);
    expect(out).toContain("line 1: platform");
  });

  it("checks topics against a list given with --topics", () => {
    const topics = join(dir, "topics.json");
    writeFileSync(topics, JSON.stringify(["something_else"]));
    const { code, out } = run(jsonl(asset()), "--topics", topics);
    expect(code).toBe(1);
    expect(out).toContain("not in the approved topic list");
  });

  it("accepts OVNI's starter topics with --topics starter", () => {
    const { code, out } = run(jsonl(asset({ topics: ["fundraising"] })), "--topics", "starter");
    expect(code).toBe(0);
    expect(out).toContain("OK");
    expect(run(jsonl(asset({ topics: ["made_up"] })), "--topics", "starter").code).toBe(1);
  });

  it("exits 2 with usage when no file is given", () => {
    const result = spawnSync("node", [cli], { encoding: "utf8" });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("Usage");
  });
});
