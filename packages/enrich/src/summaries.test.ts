import { describe, expect, it } from "vitest";
import { createAnthropic, summariseChunks, SummaryError } from "./summaries.ts";
import { fakeFetch, json } from "./test/fake-fetch.ts";

const work = { title: "Episode 7: a pretend seed round", show: "le_test", guest: "Sam Placeholder" };
const chunks = [
  { ordinal: 1, text: "We raised a made up seed round from three imaginary funds." },
  { ordinal: 2, text: "Ensuite nous avons recruté nos dix premiers ingénieurs fictifs." },
];

function message(text: string, stop_reason = "end_turn") {
  return json({
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-haiku-5-5",
    content: [{ type: "text", text }],
    stop_reason,
    stop_sequence: null,
    usage: { input_tokens: 300, output_tokens: 60 },
  });
}

const recorded = JSON.stringify({
  summaries: [
    { ordinal: 1, summary: "The guest describes raising a seed round from three funds." },
    { ordinal: 2, summary: "L'invité raconte le recrutement des dix premiers ingénieurs." },
  ],
});

describe("summariseChunks", () => {
  it("summarises every chunk of a work in one Haiku call with structured output", async () => {
    const { fetch, calls } = fakeFetch([message(recorded)]);
    const summaries = await summariseChunks(createAnthropic({ apiKey: "test-key", fetch }), work, chunks);

    expect(summaries.get(1)).toBe("The guest describes raising a seed round from three funds.");
    expect(summaries.get(2)).toBe("L'invité raconte le recrutement des dix premiers ingénieurs.");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://api.anthropic.com/v1/messages");
    const body = calls[0]!.body as {
      model: string;
      output_config: { effort: string; format: { type: string } };
      messages: { content: string }[];
    };
    expect(body.model).toBe("claude-haiku-5-5");
    expect(body.output_config.effort).toBe("low");
    expect(body.output_config.format.type).toBe("json_schema");
    expect(JSON.parse(body.messages[0]!.content)).toEqual({ work, passages: chunks });
  });

  it("fails when a chunk comes back without a summary", async () => {
    const partial = JSON.stringify({ summaries: [{ ordinal: 1, summary: "Only the first." }] });
    const { fetch } = fakeFetch([message(partial)]);
    await expect(summariseChunks(createAnthropic({ apiKey: "k", fetch }), work, chunks)).rejects.toThrow(
      "No summary for chunk ordinals 2",
    );
  });

  it("fails on a refusal instead of returning empty summaries", async () => {
    const { fetch } = fakeFetch([message("", "refusal")]);
    await expect(summariseChunks(createAnthropic({ apiKey: "k", fetch }), work, chunks)).rejects.toThrow(SummaryError);
  });

  it("makes no call for a work with no chunks to summarise", async () => {
    const { fetch, calls } = fakeFetch([]);
    expect((await summariseChunks(createAnthropic({ apiKey: "k", fetch }), work, [])).size).toBe(0);
    expect(calls).toHaveLength(0);
  });
});
