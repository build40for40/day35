import { describe, expect, it } from "vitest";
import { chunkTopicQuestion, matchQuestions } from "./questions.ts";

const topic = {
  id: "fundraising",
  label_en: "Fundraising",
  belongs: "Raising money from investors.",
  not_belongs: "Grants from public bodies.",
};

describe("chunkTopicQuestion", () => {
  it("asks whether the passage is mainly about the topic, with belongs and not_belongs as criteria", () => {
    const question = chunkTopicQuestion(topic);
    expect(question.type).toBe("noul");
    expect(question.instructions).toBe("Is `passage` mainly about Fundraising?");
    expect(question.criteria?.true).toContain("Raising money from investors.");
    expect(question.criteria?.false).toContain("Grants from public bodies.");
  });

  it("leaves the exclusion out when the topic has no not_belongs line", () => {
    const question = chunkTopicQuestion({ ...topic, not_belongs: null });
    expect(question.criteria?.false).not.toContain("does not count");
  });
});

describe("matchQuestions", () => {
  it("asks the three Nouls the decision table reads", () => {
    expect(Object.keys(matchQuestions)).toEqual(["same_content", "same_guest", "clip_of"]);
    for (const question of Object.values(matchQuestions)) expect(question.type).toBe("noul");
  });
});
