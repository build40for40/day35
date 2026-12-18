import { describe, expect, it } from "vitest";
import { STARTER_TOPICS, STARTER_TOPIC_IDS, TopicSchema } from "../src/index.ts";

describe("starter topics", () => {
  it("are all valid topic records with unique ids", () => {
    for (const topic of STARTER_TOPICS) expect(TopicSchema.safeParse(topic).success).toBe(true);
    expect(new Set(STARTER_TOPIC_IDS).size).toBe(STARTER_TOPICS.length);
  });

  it("only point at ids that exist when they mention another topic", () => {
    for (const topic of STARTER_TOPICS) {
      for (const [, id] of (topic.not_belongs ?? "").matchAll(/\b([a-z]+_[a-z_]+)\b/g)) {
        expect(STARTER_TOPIC_IDS, `${topic.id} mentions ${id}`).toContain(id);
      }
    }
  });
});
