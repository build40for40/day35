import { describe, expect, it } from "vitest";
import { createRegistry, defaultRegistry, mergeResults } from "./registry.ts";
import type { MetricSource } from "./types.ts";

const source = (id: string, priority: number, over: Partial<MetricSource> = {}): MetricSource => ({
  id,
  label: id,
  priority,
  covers: ["youtube"],
  implemented: true,
  unlocks: [],
  fetch: async () => ({ ok: false, reason: "not_connected" }),
  ...over,
});

describe("registry", () => {
  it("lists every source but only calls implemented ones for the platforms they cover, best first", () => {
    const registry = createRegistry([source("low", 10), source("stub", 99, { implemented: false }), source("high", 50), source("other", 70, { covers: ["linkedin"] })]);
    expect(registry.all().map((s) => s.id)).toEqual(["stub", "other", "high", "low"]);
    expect(registry.forPlatform("youtube").map((s) => s.id)).toEqual(["high", "low"]);
    expect(registry.forPlatform("spotify")).toEqual([]);
  });

  it("ships public-page and unipile as the implemented sources, with the two API stubs documented", () => {
    expect(defaultRegistry.all().map((s) => [s.id, s.implemented])).toEqual([
      ["linkedin-api", false],
      ["youtube-api", false],
      ["unipile", true],
      ["public-page", true],
    ]);
    for (const stub of defaultRegistry.all().filter((s) => !s.implemented)) expect(stub.unlocks.length).toBeGreaterThan(0);
  });

  it("stubs say not implemented if anyone calls them", async () => {
    const stub = defaultRegistry.all().find((s) => s.id === "youtube-api")!;
    expect(await stub.fetch({} as never, {} as never)).toEqual({ ok: false, reason: "not_implemented" });
  });
});

describe("mergeResults", () => {
  const api = source("api", 90);
  const page = source("page", 10);

  it("lets the higher priority source win per metric and the lower one fill gaps", () => {
    const merged = mergeResults([
      { source: page, result: { ok: true, captured_at: "2026-12-18T10:00:00Z", metrics: { views: 100, likes: 9 } } },
      { source: api, result: { ok: true, captured_at: "2026-12-18T09:00:00Z", metrics: { views: 120, watch_time_sec: 5000 } } },
    ]);
    expect(merged.metrics).toEqual({ views: 120, watch_time_sec: 5000, likes: 9 });
    expect(merged.sources).toEqual(["api", "page"]);
    expect(merged.captured_at).toBe("2026-12-18T10:00:00Z");
  });

  it("records why a source gave nothing and drops invalid numbers", () => {
    const merged = mergeResults([
      { source: api, result: { ok: false, reason: "not_connected" } },
      { source: page, result: { ok: true, captured_at: "2026-12-18T10:00:00Z", metrics: { views: -4, likes: 2.5, comments: 3 } } },
    ]);
    expect(merged.metrics).toEqual({ comments: 3 });
    expect(merged.sources).toEqual(["page"]);
    expect(merged.misses).toEqual([{ source: "api", reason: "not_connected" }]);
  });

  it("is empty when nothing was found", () => {
    expect(mergeResults([{ source: page, result: { ok: false, reason: "no_public_numbers", detail: "x" } }])).toEqual({
      metrics: {},
      sources: [],
      captured_at: null,
      misses: [{ source: "page", reason: "no_public_numbers", detail: "x" }],
    });
  });
});
