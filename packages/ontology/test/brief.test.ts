import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildBrief, topicTable } from "../src/brief.ts";
import type { Topic } from "../src/tenant.ts";

const topic = (id: string, over: Partial<Topic> = {}): Topic => ({ id, parent_id: null, label_en: id, label_fr: id, belongs: `About ${id}.`, not_belongs: null, ...over });
const topics = [topic("alpha"), topic("beta", { not_belongs: "Not alpha." }), topic("beta_one", { parent_id: "beta" })];

describe("tagging brief", () => {
  it("lists parents with their sub-topics underneath", () => {
    const table = topicTable(topics);
    expect(table.indexOf("`beta`")).toBeLessThan(table.indexOf("`beta_one` (sub-topic of `beta`)"));
    expect(table).toContain("Has sub-topics: beta_one");
    expect(table).not.toContain("alpha` | About alpha. Has sub-topics");
  });

  it("names the topics with a warning as easy to over-apply, and none when there are none", () => {
    expect(buildBrief({ tenant: "Test", about: "A test.", topics, topicListVersion: 3 })).toContain("`beta` each carry");
    expect(buildBrief({ tenant: "Test", about: "A test.", topics: [topic("alpha")], topicListVersion: 1 })).not.toContain("Easy to over-apply");
  });

  it("carries the tenant, the list version and the transcript note", () => {
    const brief = buildBrief({ tenant: "Acme", about: "Acme makes a show.", transcriptNote: "Speakers are not labelled.", topics, topicListVersion: 3 });
    expect(brief).toContain("# Tagging brief: Acme (topic list version 3)");
    expect(brief).toContain("Acme makes a show. Speakers are not labelled.");
    expect(brief).toContain('"topic_list_version": 3');
  });

  it("splits one list into asset topics and segment topics when given a prefix", () => {
    const list = [topic("for_health"), topic("for_kids"), topic("planning"), topic("planning_scope", { parent_id: "planning" })];
    const brief = buildBrief({ tenant: "Acme", about: "A show.", topics: list, topicListVersion: 2, assetPrefix: "for_" });
    const [assetPart, segmentPart] = brief.split("### Segment topics");
    expect(assetPart).toContain("`for_health`");
    expect(assetPart).not.toContain("`planning`");
    expect(segmentPart).toContain("`planning_scope` (sub-topic of `planning`)");
    expect(segmentPart).not.toContain("`for_health`");
    expect(brief).toContain("Never put an asset topic on a segment");
  });

  it("stays single-facet when the prefix matches nothing", () => {
    const brief = buildBrief({ tenant: "Acme", about: "A show.", topics, topicListVersion: 1, assetPrefix: "for_" });
    expect(brief).not.toContain("### Segment topics");
    expect(brief).toContain("## The approved topic list");
  });

  it("pipes in a definition cannot break the table", () => {
    expect(topicTable([topic("a", { belongs: "One | two." })])).toContain("One / two.");
  });
});

describe("brief CLI", () => {
  const cli = fileURLToPath(new URL("../src/brief-cli.ts", import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), "ontology-brief-"));
  const path = join(dir, "topics.json");
  writeFileSync(path, JSON.stringify(topics));
  const run = (...args: string[]) => spawnSync("node", [cli, ...args], { encoding: "utf8" });

  it("prints a brief from a topic list file", () => {
    const result = run("--tenant", "Acme", "--about", "A show.", "--topics", path, "--version", "2");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("# Tagging brief: Acme (topic list version 2)");
  });

  it("exits 2 on missing arguments, a bad list or an unknown option", () => {
    expect(run().status).toBe(2);
    const bad = join(dir, "bad.json");
    writeFileSync(bad, JSON.stringify([{ id: "x" }]));
    expect(run("--tenant", "A", "--about", "B", "--topics", bad).status).toBe(2);
    expect(run("--tenant", "A", "--about", "B", "--topics", path, "--nope", "1").status).toBe(2);
  });
});
