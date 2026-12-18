import { describe, expect, it } from "vitest";
import { seedTenant } from "../test/seed.ts";
import { locate, searchContent } from "./content.ts";
import { fakeServices, seedWork } from "./test-fixtures.ts";
import { chunkVectorId } from "./vectors.ts";

async function setup() {
  const { db } = await seedTenant();
  const services = fakeServices();
  await seedWork(db, services.vectors, {
    id: "w-fr",
    title: "Lever en 2026",
    show: "le_test",
    language: "fr",
    platforms: ["youtube", "spotify"],
    chunks: [
      {
        id: "fr-1",
        text: "La levée de fonds est devenue plus lente, les fonds attendent la traction.",
        summary: "Pourquoi la levée de fonds ralentit.",
        topics: [["fundraising", 0.9]],
        start_ms: 750_000,
        end_ms: 840_000,
      },
    ],
  });
  await seedWork(db, services.vectors, {
    id: "w-en",
    title: "Backing the weird stuff",
    chunks: [
      {
        id: "en-zorblax",
        text: "We backed Zorblax because their founders had shipped hardware before.",
        position: 0.3,
      },
      {
        id: "en-both",
        text: "Zorblax raised their round from investors who understood quantum physics.",
        summary: "Zorblax raising money for deep tech.",
        topics: [
          ["fundraising", 0.8],
          ["deeptech", 0.75],
        ],
      },
    ],
  });
  return { db, services };
}

describe("searchContent", () => {
  it("finds a French passage from an English query through the vector side alone", async () => {
    const { db, services } = await setup();
    const { results } = await searchContent(db, services, { query: "raising money" });

    const french = results.find((r) => r.chunk_id === "fr-1");
    expect(french?.ranks).toEqual({ vector: expect.any(Number), keyword: null });
    expect(services.embedCalls[0]).toEqual({ texts: ["raising money"], inputType: "query" });
  });

  it("finds a proper noun no embedding knows through the keyword side alone", async () => {
    const { db, services } = await setup();
    const { results } = await searchContent(db, services, { query: "Zorblax" });

    expect(results.map((r) => r.chunk_id).sort()).toEqual(["en-both", "en-zorblax"]);
    expect(results.every((r) => r.ranks.vector === null && r.ranks.keyword !== null)).toBe(true);
  });

  it("fuses both sides so a chunk found by each comes first", async () => {
    const { db, services } = await setup();
    const { results } = await searchContent(db, services, { query: "Zorblax funding" });

    expect(results[0]).toMatchObject({ chunk_id: "en-both", ranks: { vector: 2, keyword: 1 } });
    expect(results[0]!.rrf_score).toBeCloseTo(1 / 62 + 1 / 61);
    expect(results.map((r) => r.chunk_id)).toEqual(["en-both", "fr-1", "en-zorblax"]);
  });

  it("returns the work, every platform URL, topics and where the moment sits", async () => {
    const { db, services } = await setup();
    const { results } = await searchContent(db, services, { query: "levée de fonds" });
    const [top] = results;

    expect(top).toMatchObject({
      chunk_id: "fr-1",
      summary: "Pourquoi la levée de fonds ralentit.",
      topics: [{ id: "fundraising", score: 0.9, source: "typesafe" }],
      location: { timing: "exact", start_ms: 750_000, timestamp: "12:30", label: "at 12:30" },
      work: { id: "w-fr", title: "Lever en 2026", show: "le_test", language: "fr" },
    });
    expect(top!.assets.map((a) => a.url).sort()).toEqual([
      "https://example.com/spotify/w-fr",
      "https://example.com/youtube/w-fr",
    ]);
  });

  it("reranks the fused top 20 on summary and passage", async () => {
    const { db } = await seedTenant();
    const services = fakeServices((_query, _doc, index) => index);
    for (let i = 0; i < 25; i++) {
      await seedWork(db, services.vectors, {
        id: `w-${i}`,
        title: `Episode ${i}`,
        chunks: [{ id: `c-${i}`, text: `Fundraising lesson number ${i}.`, summary: `Lesson ${i}` }],
      });
    }

    const { results } = await searchContent(db, services, { query: "fundraising", limit: 3 });

    const [call] = services.rerankCalls;
    expect(call!.documents).toHaveLength(20);
    expect(call!.topK).toBe(3);
    expect(call!.documents[0]).toMatch(/^Lesson \d+\n\nFundraising lesson number \d+\.$/);
    // This reranker prefers the last document it was given, so the order is the reranker's, not the fusion's.
    expect(results.map((r) => r.score)).toEqual([19, 18, 17]);
    expect(results[0]!.text).toBe(call!.documents[19]!.split("\n\n")[1]);
  });

  describe("filters", () => {
    it("passes them to Vectorize as metadata and applies them in SQL", async () => {
      const { db, services } = await setup();
      const { results } = await searchContent(db, services, {
        query: "Zorblax funding levée",
        filters: { show: "le_test", language: "fr", published_after: "2026-01-01", timeliness: "evergreen" },
      });

      expect(services.vectors.queries[0]!.options).toEqual({
        topK: 50,
        namespace: db.tenantId,
        filter: {
          type: "chunk",
          show: "le_test",
          language: "fr",
          timeliness: "evergreen",
          published_at: { $gte: Date.parse("2026-01-01") / 1000 },
        },
      });
      expect(results.map((r) => r.chunk_id)).toEqual(["fr-1"]);
    });

    it("filters by any of a chunk's topics, not only the one on its vector", async () => {
      const { db, services } = await setup();
      const { results } = await searchContent(db, services, { query: "Zorblax quantum", filters: { topic: "deeptech" } });

      expect(results.map((r) => r.chunk_id)).toEqual(["en-both"]);
      expect(results[0]!.ranks).toEqual({ vector: null, keyword: 1 });
    });

    it("drops works published before the date and works of another kind", async () => {
      const { db, services } = await setup();
      await seedWork(db, services.vectors, {
        id: "w-old",
        title: "Old Zorblax post",
        kind: "post",
        published_at: "2024-03-01T09:00:00Z",
        chunks: [{ id: "old-1", text: "Zorblax announced its seed." }],
      });

      const recent = await searchContent(db, services, { query: "Zorblax", filters: { published_after: "2025-01-01T00:00:00Z" } });
      expect(recent.results.map((r) => r.chunk_id)).not.toContain("old-1");

      const posts = await searchContent(db, services, { query: "Zorblax", filters: { kind: "post" } });
      expect(posts.results.map((r) => r.chunk_id)).toEqual(["old-1"]);
    });
  });

  it("never returns another tenant's chunks, even from a stray vector in this tenant's namespace", async () => {
    const mine = await seedTenant();
    const theirs = await seedTenant("Other Fund");
    const services = fakeServices();
    await seedWork(theirs.db, services.vectors, {
      id: "w-theirs",
      title: "Their Zorblax episode",
      chunks: [{ id: "theirs-1", text: "Zorblax raised a round from investors." }],
    });
    services.vectors.upsert([
      { id: chunkVectorId("theirs-1"), namespace: mine.tenantId, values: [1, 0, 0, 0], metadata: { type: "chunk" } },
    ]);

    expect((await searchContent(mine.db, services, { query: "Zorblax raised a round" })).results).toEqual([]);
    expect(services.rerankCalls).toEqual([]);
    expect(services.vectors.queries[0]!.options.namespace).toBe(mine.tenantId);

    const own = await searchContent(theirs.db, services, { query: "Zorblax" });
    expect(own.results.map((r) => r.chunk_id)).toEqual(["theirs-1"]);
  });
});

describe("locate", () => {
  const base = { char_start: 0, char_end: 100, start_ms: null, end_ms: null, timing: "none" as const };

  it("gives a timestamp when the timing is exact", () => {
    expect(locate({ ...base, timing: "exact", start_ms: 3_723_000, end_ms: 3_800_000, position: 0.9 }).label).toBe("at 1:02:03");
  });

  it("gives a rough position otherwise", () => {
    expect(locate({ ...base, position: 0.05 }).label).toBe("at the start");
    expect(locate({ ...base, position: 0.35 }).label).toBe("about a third of the way in");
    expect(locate({ ...base, position: 0.52 }).label).toBe("about halfway through");
    expect(locate({ ...base, position: 0.95 }).label).toBe("near the end");
  });
});
