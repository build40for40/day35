import { describe, expect, it } from "vitest";
import { fakeFetch, json } from "./test/fake-fetch.ts";
import { batches, createVoyage, retryDelay, VoyageError } from "./voyage.ts";

const noSleep = async () => {};

function embeddings(body: unknown) {
  const { input } = body as { input: string[] };
  return json({
    object: "list",
    data: input
      .map((text, index) => ({ object: "embedding", index, embedding: [text.length, index] }))
      .reverse(),
    model: "voyage-4",
    usage: { total_tokens: 10 },
  });
}

describe("embed", () => {
  it("sends voyage-4 with the input type and 1024 dimensions, and returns vectors in input order", async () => {
    const { fetch, calls } = fakeFetch([embeddings]);
    const voyage = createVoyage({ apiKey: "test-key", fetch, sleep: noSleep });

    const vectors = await voyage.embed(["un", "deux", "three"], "document");

    expect(vectors).toEqual([
      [2, 0],
      [4, 1],
      [5, 2],
    ]);
    expect(calls[0]!.url).toBe("https://api.voyageai.com/v1/embeddings");
    expect(calls[0]!.headers.get("authorization")).toBe("Bearer test-key");
    expect(calls[0]!.body).toEqual({
      input: ["un", "deux", "three"],
      model: "voyage-4",
      input_type: "document",
      output_dimension: 1024,
    });
  });

  it("splits large inputs into batches and joins the results", async () => {
    const { fetch, calls } = fakeFetch([embeddings, embeddings, embeddings]);
    const voyage = createVoyage({ apiKey: "k", fetch, sleep: noSleep, batchSize: 2 });

    const vectors = await voyage.embed(["a", "bb", "ccc", "dddd", "eeeee"], "query");

    expect(calls.map((call) => (call.body as { input: string[] }).input)).toEqual([["a", "bb"], ["ccc", "dddd"], ["eeeee"]]);
    expect(vectors.map((vector) => vector[0])).toEqual([1, 2, 3, 4, 5]);
  });

  it("retries a 429 after the Retry-After delay", async () => {
    const waits: number[] = [];
    const { fetch, calls } = fakeFetch([json({ detail: "slow down" }, 429, { "retry-after": "2" }), embeddings]);
    const voyage = createVoyage({ apiKey: "k", fetch, sleep: async (ms) => void waits.push(ms) });

    await expect(voyage.embed(["hello"], "query")).resolves.toHaveLength(1);
    expect(calls).toHaveLength(2);
    expect(waits).toEqual([2000]);
  });

  it("gives up after maxRetries", async () => {
    const { fetch, calls } = fakeFetch([json({}, 429), json({}, 429), json({ detail: "still busy" }, 429)]);
    const voyage = createVoyage({ apiKey: "k", fetch, sleep: noSleep, maxRetries: 2 });

    await expect(voyage.embed(["hello"], "query")).rejects.toThrow(VoyageError);
    expect(calls).toHaveLength(3);
  });

  it("does not retry a 400", async () => {
    const { fetch, calls } = fakeFetch([json({ detail: "bad input" }, 400)]);
    const voyage = createVoyage({ apiKey: "k", fetch, sleep: noSleep });

    await expect(voyage.embed(["hello"], "query")).rejects.toMatchObject({ status: 400 });
    expect(calls).toHaveLength(1);
  });
});

describe("rerank", () => {
  it("sends rerank-3 and returns indexes with scores, best first", async () => {
    const { fetch, calls } = fakeFetch([
      json({
        object: "list",
        data: [
          { index: 2, relevance_score: 0.41 },
          { index: 0, relevance_score: 0.87 },
        ],
        model: "rerank-3",
        usage: { total_tokens: 30 },
      }),
    ]);
    const voyage = createVoyage({ apiKey: "k", fetch, sleep: noSleep });

    const ranked = await voyage.rerank("levée de fonds", ["a", "b", "c"], 2);

    expect(ranked).toEqual([
      { index: 0, score: 0.87 },
      { index: 2, score: 0.41 },
    ]);
    expect(calls[0]!.url).toBe("https://api.voyageai.com/v1/rerank");
    expect(calls[0]!.body).toEqual({ query: "levée de fonds", documents: ["a", "b", "c"], model: "rerank-3", top_k: 2 });
  });

  it("caps top_k at the number of documents and skips the call when there are none", async () => {
    const { fetch, calls } = fakeFetch([json({ data: [{ index: 0, relevance_score: 0.5 }] })]);
    const voyage = createVoyage({ apiKey: "k", fetch, sleep: noSleep });

    await voyage.rerank("q", ["only"], 20);
    expect(await voyage.rerank("q", [], 20)).toEqual([]);
    expect(calls).toHaveLength(1);
    expect((calls[0]!.body as { top_k: number }).top_k).toBe(1);
  });
});

describe("batches", () => {
  it("starts a new batch when the next text would pass the character budget", () => {
    expect(batches(["aaaa", "bbbb", "cc", "dddddddddd"], 10, 8)).toEqual([["aaaa", "bbbb"], ["cc"], ["dddddddddd"]]);
  });
});

describe("retryDelay", () => {
  it("uses Retry-After seconds when given, and exponential backoff otherwise", () => {
    expect(retryDelay("3", 0)).toBe(3000);
    expect(retryDelay(null, 0)).toBe(1000);
    expect(retryDelay(null, 3)).toBe(8000);
    expect(retryDelay(null, 10)).toBe(30_000);
  });
});
