import { describe, expect, it } from "vitest";
import { fakeFetch, json } from "./test/fake-fetch.ts";
import { pickTopics, tagChunkTopics } from "./topics.ts";
import { createTypeSafe } from "./typesafe.ts";

const topics = [
  { id: "fundraising", label_en: "Fundraising", belongs: "Raising money from investors.", not_belongs: null },
  { id: "deeptech", label_en: "Deep tech", belongs: "Hard science turned into companies.", not_belongs: "Apps." },
  { id: "hiring", label_en: "Hiring", belongs: "Building a team.", not_belongs: null },
];

const recorded = {
  model: "jev-1.14",
  answers: {
    fundraising: { type: "noul", noul: 0.91 },
    deeptech: { type: "noul", noul: 0.74 },
    hiring: { type: "noul", noul: 0.12 },
  },
  usage: { input_tokens: 420, output_tokens: 3 },
};

describe("tagChunkTopics", () => {
  it("asks every topic in one request and keeps the ones scoring 0.7 or more", async () => {
    const { fetch, calls } = fakeFetch([json(recorded)]);
    const judge = createTypeSafe({ apiKey: "test-key", fetch });
    const passage = "Nous avons levé dix millions pour notre puce photonique imaginaire.";

    const result = await tagChunkTopics(judge, passage, topics);

    expect(calls).toHaveLength(1);
    const body = calls[0]!.body as { state: unknown; questions: Record<string, { instructions: string }> };
    expect(body.state).toEqual({ passage });
    expect(Object.keys(body.questions)).toEqual(["fundraising", "deeptech", "hiring"]);
    expect(body.questions.deeptech!.instructions).toBe("Is `passage` mainly about Deep tech?");
    expect(result.scores).toEqual([
      { topic_id: "fundraising", score: 0.91 },
      { topic_id: "deeptech", score: 0.74 },
      { topic_id: "hiring", score: 0.12 },
    ]);
    expect(result.kept.map((entry) => entry.topic_id)).toEqual(["fundraising", "deeptech"]);
  });

  it("sends nothing when the tenant has no topics", async () => {
    const { fetch, calls } = fakeFetch([]);
    const result = await tagChunkTopics(createTypeSafe({ apiKey: "k", fetch }), "text", []);
    expect(result).toEqual({ scores: [], kept: [] });
    expect(calls).toHaveLength(0);
  });
});

describe("pickTopics", () => {
  it("keeps at most two topics at 0.7 or more, highest first", () => {
    const kept = pickTopics([
      { topic_id: "a", score: 0.7 },
      { topic_id: "b", score: 0.95 },
      { topic_id: "c", score: 0.69 },
      { topic_id: "d", score: 0.8 },
    ]);
    expect(kept).toEqual([
      { topic_id: "b", score: 0.95 },
      { topic_id: "d", score: 0.8 },
    ]);
  });
});
