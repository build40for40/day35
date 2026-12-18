import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { RelationshipListSchema, ShowListSchema, TopicListSchema, listIds } from "../src/index.ts";

const topic = (id: string, parent_id: string | null = null, not_belongs: string | null = null) => ({ id, parent_id, label_en: "Example", label_fr: "Exemple", belongs: "Fake things.", not_belongs });

describe("tenant lists", () => {
  it("accept lists in the seed shape", () => {
    expect(TopicListSchema.safeParse([topic("example_topic")]).success).toBe(true);
    expect(ShowListSchema.safeParse([{ id: "example_show", label: "Example Show", language: "fr" }]).success).toBe(true);
    expect(RelationshipListSchema.safeParse([{ id: "lp", label: "LP" }]).success).toBe(true);
  });

  it("reject duplicate ids, ids that aren't slugs and missing fields", () => {
    expect(TopicListSchema.safeParse([topic("a"), topic("a")]).success).toBe(false);
    expect(RelationshipListSchema.safeParse([{ id: "Not A Slug", label: "x" }]).success).toBe(false);
    expect(ShowListSchema.safeParse([{ id: "example_show", label: "Example Show" }]).success).toBe(false);
  });
});

describe("every tenant seed in seeds/", () => {
  const root = fileURLToPath(new URL("../../../seeds/", import.meta.url));
  const load = (tenant: string, file: string): unknown => JSON.parse(readFileSync(`${root}${tenant}/${file}`, "utf8"));

  for (const tenant of readdirSync(root)) {
    it(`${tenant} has valid topics, shows and relationships`, () => {
      const topics = TopicListSchema.parse(load(tenant, "topics.json"));
      ShowListSchema.parse(load(tenant, "shows.json"));
      RelationshipListSchema.parse(load(tenant, "relationships.json"));

      const ids = listIds(topics);
      for (const { id, not_belongs } of topics) {
        for (const [, mentioned] of (not_belongs ?? "").matchAll(/\b([a-z]+_[a-z_]+)\b/g)) {
          expect(ids, `${id} mentions ${mentioned}`).toContain(mentioned);
        }
      }
    });
  }
});
