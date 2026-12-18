import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { call, keyedTenant, type StoreTenant } from "../test/store-fixtures.ts";
import { handleAnalytics } from "./routes.ts";
import { createRegistry } from "./registry.ts";
import type { AnalyticsList, AssetAnalyticsDetail } from "./read.ts";
import { fakeSource, hit, insertAsset } from "./test-helpers.ts";

const read = <T>(response: Response) => response.json() as Promise<T>;

async function snap(t: StoreTenant, assetId: string, at: string, metrics: Record<string, number>, source: string | null = "public-page") {
  const keys = Object.keys(metrics);
  await t.db
    .prepare(
      `INSERT INTO metric_snapshots (tenant_id, asset_id, captured_at, source, ${keys.join(", ")}) VALUES (?1, ?2, ?3, ?4, ${keys.map((_, i) => `?${i + 5}`).join(", ")})`,
      assetId,
      at,
      source,
      ...keys.map((k) => metrics[k]!),
    )
    .run();
}

/** Three episodes with history, a post, an email, a Spotify copy nobody can read and an untouched one. */
async function seed(): Promise<StoreTenant> {
  const t = await keyedTenant();
  const { db } = t;
  await insertAsset(db, { id: "ep1", title: "Episode one", published_at: "2026-03-01T09:00:00Z", metrics: { views: 1500, avg_completion: 0.5, likes: 40 } });
  await insertAsset(db, { id: "ep2", title: "Episode two", published_at: "2026-04-01T09:00:00Z", metrics: { views: 900 } });
  await insertAsset(db, { id: "post1", kind: "post", platform: "linkedin", show: null, title: "A post", published_at: "2026-05-01T09:00:00Z", metrics: { likes: 12, comments: 3 } });
  await insertAsset(db, { id: "mail1", kind: "email_digest", platform: "newsletter", title: "Digest", published_at: "2026-06-01T09:00:00Z", metrics: { email_open_rate: 0.41, email_click_rate: 0.05 } });
  await insertAsset(db, { id: "sp1", platform: "spotify", title: "On Spotify", published_at: "2026-02-01T09:00:00Z" });
  await insertAsset(db, { id: "new1", title: "Not looked at", published_at: "2026-07-01T09:00:00Z" });
  await snap(t, "ep1", "2026-12-16T10:00:00.000Z", { views: 1000, likes: 30 });
  await snap(t, "ep1", "2026-12-17T10:00:00.000Z", { views: 1200, likes: 35 });
  await snap(t, "ep1", "2026-12-18T10:00:00.000Z", { views: 1500, likes: 40 });
  await snap(t, "ep2", "2026-12-17T10:00:00.000Z", { views: 900 }, null);
  await snap(t, "post1", "2026-12-17T10:00:00.000Z", { likes: 0 });
  await snap(t, "post1", "2026-12-18T10:00:00.000Z", { likes: 12 });
  await db
    .prepare(
      `INSERT INTO metric_status (tenant_id, asset_id, outcome, reason, detail, attempted_at, last_success_at) VALUES
       (?1, 'sp1', 'not_available', 'no_public_numbers', 'spotify hides it', '2026-12-18T10:00:00.000Z', NULL),
       (?1, 'ep1', 'updated', NULL, NULL, '2026-12-18T10:00:00.000Z', '2026-12-18T10:00:00.000Z'),
       (?1, 'mail1', 'not_available', 'blocked_by_robots', NULL, '2026-12-18T10:00:00.000Z', NULL)`,
    )
    .run();
  await db.prepare("UPDATE assets SET metrics_source = 'public-page' WHERE tenant_id = ?1 AND id = 'ep1'").run();
  return t;
}

const list = async (key: string, query = "") => read<AnalyticsList>(await call(key, "GET", `/analytics/assets${query}`));
const byId = (l: AnalyticsList, id: string) => l.assets.find((a) => a.id === id)!;

describe("GET /analytics/assets", () => {
  it("needs a key and is scoped to the tenant", async () => {
    expect((await call(null, "GET", "/analytics/assets")).status).toBe(401);
    const mine = await seed();
    const other = await keyedTenant("Other Fund");
    await insertAsset(other.db, { id: "theirs", metrics: { views: 1 } });
    expect((await list(mine.key)).assets.map((a) => a.id)).not.toContain("theirs");
    expect((await list(other.key)).assets.map((a) => a.id)).toEqual(["theirs"]);
    expect((await call(other.key, "GET", "/analytics/assets/ep1")).status).toBe(404);
  });

  it("gives each kind its headline, the change since the previous snapshot and a sparkline", async () => {
    const { key } = await seed();
    const l = await list(key);
    expect(l.assets).toHaveLength(6);
    const ep1 = byId(l, "ep1");
    expect(ep1.headline).toEqual([
      { metric: "views", label: "Views", unit: "count", value: 1500, change: { delta: 300, pct: 25, since: "2026-12-17T10:00:00.000Z" } },
      { metric: "avg_completion", label: "Avg completion", unit: "rate", value: 0.5, change: null },
    ]);
    expect(ep1.series).toEqual({
      metric: "views",
      points: [
        { t: "2026-12-16T10:00:00.000Z", v: 1000 },
        { t: "2026-12-17T10:00:00.000Z", v: 1200 },
        { t: "2026-12-18T10:00:00.000Z", v: 1500 },
      ],
    });
    expect(ep1).toMatchObject({ source: "public-page", metrics_updated_at: "2026-03-02T00:00:00.000Z", other_metrics: { likes: 40 }, status: { state: "ok" } });

    expect(byId(l, "mail1").headline.map((h) => [h.metric, h.value])).toEqual([["email_open_rate", 0.41], ["email_click_rate", 0.05]]);
    // A post's views were never measured: null, not zero, and the sparkline follows likes, the first headline number with history.
    const post = byId(l, "post1");
    expect(post.headline.map((h) => [h.metric, h.value])).toEqual([["views", null], ["likes", 12]]);
    expect(post.series.metric).toBe("likes");
    expect(post.headline[1]!.change).toEqual({ delta: 12, pct: null, since: "2026-12-17T10:00:00.000Z" });
    expect(post.other_metrics).toEqual({ comments: 3 });
  });

  it("says plainly when an asset has no numbers and why", async () => {
    const { key } = await seed();
    const l = await list(key);
    expect(byId(l, "sp1")).toMatchObject({
      source: null,
      metrics_updated_at: null,
      headline: [{ value: null }, { value: null }],
      series: { points: [] },
      status: { state: "unavailable", reason: "no_public_numbers", reason_text: expect.stringContaining("doesn't show"), detail: "spotify hides it" },
    });
    expect(byId(l, "new1").status).toMatchObject({ state: "waiting", last_checked_at: null });
    // Numbers we already have stay on show when the latest look failed, marked stale.
    expect(byId(l, "mail1").status).toMatchObject({ state: "stale", reason: "blocked_by_robots" });
    expect(byId(l, "ep2").source).toBe("import");
    expect(l.totals).toEqual({ assets: 6, with_numbers: 4, unavailable: 1, waiting: 1 });
  });

  it("filters by show, kind, platform and whether there are numbers", async () => {
    const { key } = await seed();
    expect((await list(key, "?kind=post")).assets.map((a) => a.id)).toEqual(["post1"]);
    expect((await list(key, "?platform=spotify")).assets.map((a) => a.id)).toEqual(["sp1"]);
    expect((await list(key, "?show=test_show&kind=episode&platform=youtube")).assets.map((a) => a.id).sort()).toEqual(["ep1", "ep2", "new1"]);
    expect((await list(key, "?has_metrics=false")).assets.map((a) => a.id).sort()).toEqual(["new1", "sp1"]);
    expect((await list(key, "?has_metrics=true")).totals.assets).toBe(4);
  });

  it("sorts by a metric's latest value, by change and by publish date, with nulls last", async () => {
    const { key } = await seed();
    expect((await list(key, "?sort=views")).assets.map((a) => a.id).slice(0, 2)).toEqual(["ep1", "ep2"]);
    expect((await list(key, "?sort=views&order=asc")).assets.map((a) => a.id).slice(0, 2)).toEqual(["ep2", "ep1"]);
    expect((await list(key, "?sort=email_open_rate")).assets[0]!.id).toBe("mail1");
    const byChange = await list(key, "?sort=change&metric=views");
    expect(byChange.assets[0]!.id).toBe("ep1");
    expect((await list(key, "?sort=published_at&order=asc")).assets[0]!.id).toBe("sp1");
    expect((await list(key)).assets[0]!.id).toBe("new1");
  });

  it("pages and shortens the sparkline", async () => {
    const { key } = await seed();
    const page = await list(key, "?limit=2&offset=1&sort=published_at");
    expect(page.assets).toHaveLength(2);
    expect(page.totals.assets).toBe(6);
    expect(byId(await list(key, "?points=2"), "ep1").series.points).toHaveLength(2);
  });

  it("rejects what it doesn't understand", async () => {
    const { key } = await seed();
    for (const query of ["?platform=myspace", "?sort=vibes", "?limit=0", "?bogus=1", "?points=1"]) expect((await call(key, "GET", `/analytics/assets${query}`)).status, query).toBe(400);
  });

  it("is quiet and empty for a tenant with no assets", async () => {
    const { key } = await keyedTenant();
    expect(await list(key)).toMatchObject({ assets: [], totals: { assets: 0, with_numbers: 0, unavailable: 0, waiting: 0 }, last_run: null });
  });
});

describe("GET /analytics/assets/:id", () => {
  it("returns the full series, with imported history marked as import", async () => {
    const { key } = await seed();
    const d = await read<AssetAnalyticsDetail>(await call(key, "GET", "/analytics/assets/ep2"));
    expect(d).toMatchObject({ id: "ep2", history: [{ captured_at: "2026-12-17T10:00:00.000Z", source: "import", views: 900 }] });
    const ep1 = await read<AssetAnalyticsDetail>(await call(key, "GET", "/analytics/assets/ep1"));
    expect(ep1.history.map((h) => h.views)).toEqual([1000, 1200, 1500]);
    expect(ep1.history[0]).toEqual({ captured_at: "2026-12-16T10:00:00.000Z", source: "public-page", views: 1000, likes: 30 });
    expect((await call(key, "GET", "/analytics/assets/nope")).status).toBe(404);
  });
});

describe("GET /analytics/sources", () => {
  it("lists the running sources and the stubs with what they would unlock", async () => {
    const { key } = await seed();
    const { sources } = await read<{ sources: { id: string; implemented: boolean; unlocks: string[] }[] }>(await call(key, "GET", "/analytics/sources"));
    expect(sources.find((s) => s.id === "public-page")).toMatchObject({ implemented: true });
    expect(sources.find((s) => s.id === "unipile")).toMatchObject({ implemented: true, priority: 80, covers: ["linkedin"] });
    expect(sources.filter((s) => !s.implemented).map((s) => s.id).sort()).toEqual(["linkedin-api", "youtube-api"]);
    expect(sources.find((s) => s.id === "youtube-api")!.unlocks).toContain("watch_time_sec");
  });
});

describe("POST /analytics/run", () => {
  it("collects for the signed-in tenant and the list then shows the outcome", async () => {
    const t = await keyedTenant();
    await insertAsset(t.db, { id: "sp1", platform: "spotify" });
    const response = await call(t.key, "POST", "/analytics/run", {});
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ trigger: "manual", attempted: 1, not_available: 1, remaining: 0 });
    const l = await list(t.key);
    expect(l.assets[0]!.status).toMatchObject({ state: "unavailable", reason: "no_public_numbers" });
    expect(l.last_run).toMatchObject({ trigger: "manual", attempted: 1 });
    expect((await call(null, "POST", "/analytics/run", {})).status).toBe(401);
    expect((await call(t.key, "POST", "/analytics/run", { limit: 0 })).status).toBe(400);
    expect((await call(t.key, "POST", "/analytics/run", "not json")).status).toBe(400);
  });

  it("looks at one asset again, but not twice in ten minutes", async () => {
    const t = await keyedTenant();
    await insertAsset(t.db, { id: "sp1", platform: "spotify" });
    expect((await call(t.key, "POST", "/analytics/run", { asset_id: "sp1" })).status).toBe(200);
    expect((await call(t.key, "POST", "/analytics/run", { asset_id: "sp1" })).status).toBe(429);
    expect((await call(t.key, "POST", "/analytics/run", { asset_id: "nope" })).status).toBe(404);
  });

  it("writes through a source, and only touches the tenant it was asked for", async () => {
    const mine = await keyedTenant();
    const theirs = await keyedTenant();
    await insertAsset(mine.db, { id: "e1" });
    await insertAsset(theirs.db, { id: "e1" });
    const source = fakeSource("page", 10, { e1: hit({ views: 321 }) });
    const response = await handleAnalytics(new Request("https://x.test/day35/api/analytics/run", { method: "POST", body: "{}" }), "/analytics/run", env, mine.tenantId, {
      registry: createRegistry([source]),
      now: () => new Date("2026-12-18T10:00:30.000Z"),
    });
    expect(await response!.json()).toMatchObject({ updated: 1 });
    expect(source.calls).toEqual(["e1"]);
    expect(await list(mine.key).then((l) => l.assets[0]!.headline[0]!.value)).toBe(321);
    expect(await list(theirs.key).then((l) => l.assets[0]!.headline[0]!.value)).toBeNull();
  });

  it("ignores routes that aren't its own", async () => {
    const t = await keyedTenant();
    expect(await handleAnalytics(new Request("https://x.test/x"), "/assets", env, t.tenantId)).toBeNull();
    expect((await call(t.key, "DELETE", "/analytics/assets/x")).status).toBe(404);
  });
});
