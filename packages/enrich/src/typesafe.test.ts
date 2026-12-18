import { noul } from "@typesafe-ai/sdk";
import { describe, expect, it } from "vitest";
import { fakeFetch, json } from "./test/fake-fetch.ts";
import { createTypeSafe } from "./typesafe.ts";

describe("createTypeSafe", () => {
  it("sends requests through the injected fetch with the API key", async () => {
    const { fetch, calls } = fakeFetch([json({ model: "jev", answers: { ok: { type: "noul", noul: 0.8 } }, usage: {} })]);
    const judge = createTypeSafe({ apiKey: "test-key", fetch });

    const { answers } = await judge.systemOne({ state: "fake", questions: { ok: noul("Is this fake?") } });

    expect(answers.ok.noul).toBe(0.8);
    expect(calls[0]!.url).toBe("https://api.typesafe.ai/v1/systemone");
    expect(calls[0]!.headers.get("authorization")).toBe("Bearer test-key");
  });
});
