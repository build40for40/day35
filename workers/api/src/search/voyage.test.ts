import { describe, expect, it } from "vitest";
import { SearchError } from "./deps.ts";
import { searchVoyage } from "./voyage.ts";

function answering(status: number, headers: Record<string, string> = {}) {
  let calls = 0;
  const fetch = async () => {
    calls++;
    return new Response(JSON.stringify({ detail: "nope" }), { status, headers });
  };
  return { fetch: fetch as typeof globalThis.fetch, calls: () => calls };
}

describe("searchVoyage", () => {
  it("answers a rate limit with a busy SearchError after one request, without waiting", async () => {
    const { fetch, calls } = answering(429, { "retry-after": "60" });
    const started = Date.now();

    const error = await searchVoyage({ apiKey: "test-key", fetch }).embed(["hello"], "query").catch((e: unknown) => e);

    expect(error).toBeInstanceOf(SearchError);
    expect(error).toMatchObject({ status: 503, message: "Search is busy right now. Try again in a minute." });
    expect(calls()).toBe(1);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("answers a provider failure with a 502 SearchError after one request", async () => {
    const { fetch, calls } = answering(500);

    const error = await searchVoyage({ apiKey: "test-key", fetch }).rerank("hello", ["a doc"], 1).catch((e: unknown) => e);

    expect(error).toMatchObject({ status: 502 });
    expect(error).toBeInstanceOf(SearchError);
    expect(calls()).toBe(1);
  });
});
