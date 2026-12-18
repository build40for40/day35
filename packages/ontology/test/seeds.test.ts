import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  RelationshipListSchema,
  ShowListSchema,
  SubKindListSchema,
  SubPlatformListSchema,
  SubSegmentListSchema,
  TopicListSchema,
} from "../src/tenant.ts";

// Every tenant seed in seeds/<tenant>/ has to be a valid set of lists, so a bad seed fails CI before anyone tags against it.
const seeds = fileURLToPath(new URL("../../../seeds", import.meta.url));
const files = {
  "topics.json": TopicListSchema,
  "shows.json": ShowListSchema,
  "relationships.json": RelationshipListSchema,
  "sub-kinds.json": SubKindListSchema,
  "sub-platforms.json": SubPlatformListSchema,
  "sub-segments.json": SubSegmentListSchema,
} as const;
const required = ["topics.json", "shows.json", "relationships.json"];

describe.each(readdirSync(seeds, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name))("seed %s", (tenant) => {
  it.each(required)("has %s", (name) => {
    expect(existsSync(join(seeds, tenant, name))).toBe(true);
  });

  it.each(Object.keys(files))("has a valid %s when present", (name) => {
    const path = join(seeds, tenant, name);
    if (!existsSync(path)) return;
    const result = files[name as keyof typeof files].safeParse(JSON.parse(readFileSync(path, "utf8")));
    expect(result.success, result.success ? "" : result.error.message).toBe(true);
  });

  it("gives every relationship list the none value", () => {
    const list = JSON.parse(readFileSync(join(seeds, tenant, "relationships.json"), "utf8")) as { id: string }[];
    expect(list.map((item) => item.id)).toContain("none");
  });
});
