import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { asset, jsonl, lp } from "./fixtures.ts";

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

  function list(name: string, items: unknown) {
    const path = join(dir, name);
    writeFileSync(path, JSON.stringify(items));
    return path;
  }
  const topics = list("topics.json", [{ id: "example_topic", parent_id: null, label_en: "Example", label_fr: "Exemple", belongs: "Fake things.", not_belongs: null }]);
  const shows = list("shows.json", [{ id: "example_show", label: "Example Show", language: "en" }]);
  const relationships = list("relationships.json", [{ id: "lp", label: "LP" }, { id: "none", label: "No relationship" }]);
  const lists = ["--topics", topics, "--shows", shows, "--relationships", relationships];

  it("checks records against a tenant's list files", () => {
    expect(run(jsonl(asset(), lp()), ...lists).code).toBe(0);
    const { code, out } = run(jsonl(asset({ topics: [{ topic: "made_up", confidence: 0.9 }], show: "other_show" }), lp({ relationship_to_tenant: ["stranger"] })), ...lists);
    expect(code).toBe(1);
    expect(out).toContain('"made_up" is not in the approved topic list');
    expect(out).toContain('"other_show" is not one of this tenant\'s shows');
    expect(out).toContain('"stranger" is not one of this tenant\'s relationships');
  });

  it("reports topic broadness, and needs a topic list to do it", () => {
    const withBroadness = run(jsonl(asset()), "--topics", topics, "--broadness");
    expect(withBroadness.code).toBe(0);
    expect(withBroadness.out).toContain("Topic broadness");
    expect(withBroadness.out).toContain("example_topic");
    const noList = run(jsonl(asset()), "--broadness");
    expect(noList.code).toBe(2);
    expect(noList.err).toContain("--topics");
  });

  it("reports assets tagged against an older topic list", () => {
    expect(run(jsonl(asset({ topic_list_version: 1 })), "--topic-version", "2").out).toContain("Needs re-tagging (older topic list): 1");
  });

  it("exits 2 when a list file is not in the seed shape", () => {
    const { code, err } = run(jsonl(asset()), "--shows", list("bad-shows.json", ["example_show"]));
    expect(code).toBe(2);
    expect(err).toContain("--shows");
  });

  it("exits 2 with usage when no file is given", () => {
    const result = spawnSync("node", [cli], { encoding: "utf8" });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("Usage");
  });
});
