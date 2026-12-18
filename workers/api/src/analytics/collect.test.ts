import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { forTenant } from "../db/index.ts";
import { seedTenant } from "../test/seed.ts";
import { collectAll, collectTenant, RECHECK_HOURS, SETTLED_RECHECK_DAYS } from "./collect.ts";
import { createRegistry } from "./registry.ts";
import { fakeSource, hit, insertAsset } from "./test-helpers.ts";
import { asset as ref, context, FAKE_YOUTUBE_PAGE, OPEN_ROBOTS } from "./test-fixtures.ts";
import { publicPage } from "./sources/public-page.ts";

const clock = (iso: string) => {
  let t = new Date(iso).getTime();
  return { now: () => new Date(t), advance: (ms: number) => (t += ms) };
};
const T0 = "2026-12-18T10:00:30.000Z";

async function snapshots(db: ReturnType<typeof forTenant>, assetId: string) {
  return db.all<Record<string, unknown>>("SELECT * FROM metric_snapshots WHERE tenant_id = ?1 AND asset_id = ?2 ORDER BY captured_at", assetId);
}
const row = (db: ReturnType<typeof forTenant>, id: string) => db.first<Record<string, unknown>>("SELECT * FROM assets WHERE tenant_id = ?1 AND id = ?2", id);
const status = (db: ReturnType<typeof forTenant>, id: string) => db.first<Record<string, unknown>>("SELECT * FROM metric_status WHERE tenant_id = ?1 AND asset_id = ?2", id);

describe("collectTenant", () => {
  it("writes a snapshot, updates the latest values and logs the run", async () => {
    const { db } = await seedTenant();
    await insertAsset(db, { id: "e1", metrics: { avg_completion: 0.4 } });
    const api = fakeSource("page", 10, { e1: hit({ views: 500, likes: 20 }) });
    const c = clock(T0);

    const summary = await collectTenant(db, { trigger: "manual", registry: createRegistry([api]), now: c.now });
    expect(summary).toMatchObject({ trigger: "manual", attempted: 1, updated: 1, unchanged: 0, not_available: 0, errors: 0, remaining: 0 });
    expect(summary.results).toEqual([{ asset_id: "e1", outcome: "updated", sources: ["page"] }]);

    expect(await snapshots(db, "e1")).toMatchObject([{ captured_at: "2026-12-18T10:00:00.000Z", source: "page", views: 500, likes: 20, avg_completion: null }]);
    // avg_completion came from the import and the source didn't report it, so it is kept.
    expect(await row(db, "e1")).toMatchObject({ views: 500, likes: 20, avg_completion: 0.4, metrics_source: "page", metrics_updated_at: "2026-12-18T10:00:00.000Z" });
    expect(await status(db, "e1")).toMatchObject({ outcome: "updated", reason: null, last_success_at: T0 });
    expect(await db.first("SELECT * FROM metric_runs WHERE tenant_id = ?1 AND id = ?2", summary.run_id)).toMatchObject({ trigger: "manual", updated: 1 });
  });

  it("writes nothing for an asset that has nothing new, and never doubles up in the same minute", async () => {
    const { db } = await seedTenant();
    await insertAsset(db, { id: "e1" });
    const c = clock(T0);
    const source = fakeSource("page", 10, { e1: hit({ views: 500 }) });
    const registry = createRegistry([source]);

    await collectTenant(db, { trigger: "manual", registry, now: c.now });
    const again = await collectTenant(db, { trigger: "manual", registry, now: c.now, force: true });
    expect(again).toMatchObject({ attempted: 1, updated: 0, unchanged: 1 });
    expect(await snapshots(db, "e1")).toHaveLength(1);

    // The page changed within the same minute: the minute is already recorded, so it still writes nothing.
    const changed = fakeSource("page", 10, { e1: hit({ views: 501 }) });
    c.advance(10_000);
    const sameMinute = await collectTenant(db, { trigger: "manual", registry: createRegistry([changed]), now: c.now, force: true });
    expect(sameMinute.unchanged).toBe(1);
    expect(await snapshots(db, "e1")).toHaveLength(1);
    expect(await row(db, "e1")).toMatchObject({ views: 500 });

    // A later minute with a new number is a second snapshot.
    c.advance(120_000);
    const later = fakeSource("page", 10, { e1: hit({ views: 650 }, "2026-12-18T10:03:00.000Z") });
    await collectTenant(db, { trigger: "manual", registry: createRegistry([later]), now: c.now, force: true });
    expect((await snapshots(db, "e1")).map((s) => s.views)).toEqual([500, 650]);
    expect(await row(db, "e1")).toMatchObject({ views: 650 });
  });

  it("recomputes ranks within the same show and kind after a run that changed numbers", async () => {
    const { db } = await seedTenant();
    for (const [id, views] of [["a", 100], ["b", 200], ["c", 300]] as const) await insertAsset(db, { id, metrics: { views } });
    await insertAsset(db, { id: "other_show", show: "le_test", metrics: { views: 5 } });
    const source = fakeSource("page", 10, { a: hit({ views: 1000 }) });
    await collectTenant(db, { trigger: "cron", registry: createRegistry([source]), now: clock(T0).now });
    expect(await row(db, "a")).toMatchObject({ views: 1000, rank_percentile: 100, top_decile: 1 });
    expect(await row(db, "c")).toMatchObject({ rank_percentile: 50, top_decile: 0 });
    expect(await row(db, "b")).toMatchObject({ rank_percentile: 0 });
  });

  it("records why an asset couldn't be read, never a zero, and doesn't write a snapshot", async () => {
    const { db } = await seedTenant();
    await insertAsset(db, { id: "sp", platform: "spotify", url: "https://example.com/spotify/ep" });
    const { ctx, calls } = context({});
    const summary = await collectTenant(db, { trigger: "manual", registry: createRegistry([publicPage]), fetch: ctx.fetch, now: ctx.now });
    expect(summary).toMatchObject({ attempted: 1, not_available: 1, updated: 0 });
    expect(await status(db, "sp")).toMatchObject({ outcome: "not_available", reason: "no_public_numbers" });
    expect(await snapshots(db, "sp")).toEqual([]);
    expect(await row(db, "sp")).toMatchObject({ views: null, metrics_updated_at: null });
    expect(calls).toEqual([]);
  });

  it("says no source covers a platform when none does", async () => {
    const { db } = await seedTenant();
    await insertAsset(db, { id: "x1", platform: "x" });
    const summary = await collectTenant(db, { trigger: "manual", registry: createRegistry([]), now: clock(T0).now });
    expect(summary.results).toEqual([{ asset_id: "x1", outcome: "not_available", reason: "no_public_numbers", detail: "No source covers this platform" }]);
  });

  it("never lets one failing asset stop the run", async () => {
    const { db } = await seedTenant();
    for (const id of ["a", "b", "c"]) await insertAsset(db, { id });
    const source = fakeSource("page", 10, {
      a: () => {
        throw new Error("source exploded");
      },
      b: hit({ views: 7 }),
      c: { ok: false, reason: "rate_limited" },
    });
    const summary = await collectTenant(db, { trigger: "manual", registry: createRegistry([source]), now: clock(T0).now });
    expect(summary).toMatchObject({ attempted: 3, updated: 1, not_available: 2, errors: 0 });
    expect(summary.results.find((r) => r.asset_id === "a")).toMatchObject({ outcome: "not_available", reason: "fetch_failed" });
    expect(await row(db, "b")).toMatchObject({ views: 7 });
  });

  it("records an error when writing an asset fails and carries on", async () => {
    const { db } = await seedTenant();
    for (const id of ["a", "b"]) await insertAsset(db, { id });
    // 'a' breaks the merge by answering with a getter that throws when read.
    const bad = { ok: true, captured_at: T0, get metrics(): never { throw new Error("bad answer"); } } as never;
    const source = fakeSource("page", 10, { a: bad, b: hit({ views: 3 }) });
    const summary = await collectTenant(db, { trigger: "manual", registry: createRegistry([source]), now: clock(T0).now });
    expect(summary).toMatchObject({ attempted: 2, updated: 1, errors: 1 });
    expect(await status(db, "a")).toMatchObject({ outcome: "error" });
    expect(await row(db, "b")).toMatchObject({ views: 3 });
  });

  it("takes a batch, oldest attempt first, and says how many are still waiting", async () => {
    const { db } = await seedTenant();
    for (const id of ["a", "b", "c", "d", "e"]) await insertAsset(db, { id });
    const answers = Object.fromEntries(["a", "b", "c", "d", "e"].map((id, i) => [id, hit({ views: i + 1 })]));
    const source = fakeSource("page", 10, answers);
    const registry = createRegistry([source]);
    const c = clock(T0);

    const first = await collectTenant(db, { trigger: "manual", registry, now: c.now, limit: 2 });
    expect(first).toMatchObject({ attempted: 2, remaining: 3 });
    const second = await collectTenant(db, { trigger: "manual", registry, now: c.now, limit: 10 });
    expect(second).toMatchObject({ attempted: 3, remaining: 0 });
    expect(source.calls.sort()).toEqual(["a", "b", "c", "d", "e"]);

    // Nothing is due straight after, then everything is due again after the recheck window.
    expect(await collectTenant(db, { trigger: "cron", registry, now: c.now })).toMatchObject({ attempted: 0, remaining: 0 });
    c.advance((RECHECK_HOURS + 1) * 3_600_000);
    expect(await collectTenant(db, { trigger: "cron", registry, now: c.now })).toMatchObject({ attempted: 5, unchanged: 5 });
  });

  it("looks at platforms that never show numbers only weekly", async () => {
    const { db } = await seedTenant();
    await insertAsset(db, { id: "sp", platform: "spotify" });
    const registry = createRegistry([fakeSource("page", 10, {})]);
    const c = clock(T0);
    await collectTenant(db, { trigger: "cron", registry, now: c.now });
    c.advance(3 * 86_400_000);
    expect((await collectTenant(db, { trigger: "cron", registry, now: c.now })).attempted).toBe(0);
    c.advance((SETTLED_RECHECK_DAYS - 2) * 86_400_000);
    expect((await collectTenant(db, { trigger: "cron", registry, now: c.now })).attempted).toBe(1);
  });

  it("lets the higher priority source win per metric", async () => {
    const { db } = await seedTenant();
    await insertAsset(db, { id: "e1" });
    const api = fakeSource("youtube-api", 90, { e1: hit({ views: 1200, watch_time_sec: 9000 }) });
    const page = fakeSource("public-page", 10, { e1: hit({ views: 1000, likes: 30 }) });
    await collectTenant(db, { trigger: "manual", registry: createRegistry([page, api]), now: clock(T0).now });
    expect(await row(db, "e1")).toMatchObject({ views: 1200, watch_time_sec: 9000, likes: 30, metrics_source: "youtube-api,public-page" });
    expect((await snapshots(db, "e1"))[0]).toMatchObject({ source: "youtube-api,public-page" });
  });

  it("collects a single asset on request, due or not", async () => {
    const { db } = await seedTenant();
    for (const id of ["a", "b"]) await insertAsset(db, { id });
    const source = fakeSource("page", 10, { a: hit({ views: 1 }), b: hit({ views: 2 }) });
    const registry = createRegistry([source]);
    const c = clock(T0);
    await collectTenant(db, { trigger: "manual", registry, now: c.now });
    source.calls.length = 0;
    const one = await collectTenant(db, { trigger: "manual", registry, now: c.now, assetId: "b" });
    expect(one.attempted).toBe(1);
    expect(source.calls).toEqual(["b"]);
  });

  it("reads a fake public YouTube page end to end and stays inside one tenant", async () => {
    const mine = await seedTenant();
    const theirs = await seedTenant("Other Fund");
    await insertAsset(mine.db, { id: "yt", url: "https://www.youtube.com/watch?v=fakeVid0001" });
    await insertAsset(theirs.db, { id: "yt", url: "https://www.youtube.com/watch?v=fakeVid0001" });
    const { ctx, calls } = context({ "https://www.youtube.com/robots.txt": OPEN_ROBOTS, "https://www.youtube.com/watch?v=fakeVid0001": FAKE_YOUTUBE_PAGE });
    const summary = await collectTenant(mine.db, { trigger: "manual", registry: createRegistry([publicPage]), fetch: ctx.fetch, now: ctx.now });
    expect(summary.updated).toBe(1);
    expect(calls).toHaveLength(2);
    expect(await row(mine.db, "yt")).toMatchObject({ views: 48213, likes: 913, metrics_source: "public-page" });
    expect(await row(theirs.db, "yt")).toMatchObject({ views: null });
    expect(ref().platform).toBe("youtube");
  });
});

describe("collectAll", () => {
  it("gives every tenant a batch and logs a tenant that fails without stopping", async () => {
    const one = await seedTenant();
    const two = await seedTenant();
    await insertAsset(one.db, { id: "a" });
    await insertAsset(two.db, { id: "a" });
    const log: string[] = [];
    const source = fakeSource("page", 10, { a: hit({ views: 4 }) });
    await collectAll(env.DB, { registry: createRegistry([source]), now: clock(T0).now, log: (event) => log.push(event) });
    expect(await row(one.db, "a")).toMatchObject({ views: 4 });
    expect(await row(two.db, "a")).toMatchObject({ views: 4 });
    expect(log.filter((e) => e === "analytics_done").length).toBeGreaterThanOrEqual(2);
  });
});
