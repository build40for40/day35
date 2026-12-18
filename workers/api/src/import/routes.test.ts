import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { AssetRow, AudienceMemberRow } from "../db/index.ts";
import { seedTenant, type SeededTenant } from "../test/seed.ts";
import type { IngestMessage } from "./messages.ts";
import type { ImportReport } from "./records.ts";
import { handleImport } from "./routes.ts";
import type { Vocabulary } from "./vocabulary.ts";

const NO_METRICS = {
  views: null,
  likes: null,
  comments: null,
  shares: null,
  saves: null,
  link_clicks: null,
  watch_time_sec: null,
  avg_completion: null,
  new_followers: null,
  email_open_rate: null,
  email_click_rate: null,
  metrics_updated_at: null,
};

const asset = (overrides: Record<string, unknown> = {}) => ({
  contract_version: "0.4",
  record_type: "asset",
  id: "fake:ep1",
  title: "A Fake Episode",
  kind: "episode",
  show: "test_show",
  episode_number: 1,
  language: "en",
  platform: "youtube",
  url: "https://example.com/watch/ep1",
  published_at: "2026-12-01T09:00:00Z",
  parent_id: null,
  text: "Welcome to a show that does not exist.",
  moments: [{ start_ms: 0, end_ms: 60_000, summary: "The pretend raise", topics: [{ topic: "fundraising", confidence: 0.9 }], clip_worthy: true }],
  guest: "Pat Example",
  people_mentioned: ["Sam Sample"],
  companies_mentioned: ["Fakeco"],
  topics: [{ topic: "fundraising", confidence: 1 }],
  topic_list_version: 1,
  sub_kind: null,
  sub_platform: null,
  topic_suggestions: [],
  keywords: ["seed round"],
  timeliness: "evergreen",
  missing_derivatives: [],
  audience_segments: ["founder"],
  tagged_by: "human",
  tag_confidence: 1,
  needs_review: false,
  tag_history: [],
  ...NO_METRICS,
  rank_percentile: null,
  top_decile: null,
  metric_snapshots: [],
  ...overrides,
});

const member = (overrides: Record<string, unknown> = {}) => ({
  contract_version: "0.4",
  record_type: "audience_member",
  id: "crm:1",
  name: "Alex Placeholder",
  linkedin_url: null,
  sub_segment: null,
  role: "Partner",
  organisation: "Fake Capital",
  city: null,
  country: "GB",
  languages: ["en"],
  topics: ["deeptech"],
  preferred_channel: "email",
  relationship_to_tenant: ["lp"],
  last_contacted_at: null,
  can_amplify: false,
  owned_channels: [],
  consent: "unknown",
  segment: "lp",
  status: "current",
  lp_type: null,
  sectors: ["imaginary robotics"],
  other_fund_commitments: null,
  overlapping_investments: null,
  board_roles: null,
  ...overrides,
});

const jsonl = (...records: object[]) => records.map((r) => JSON.stringify(r)).join("\n");

function fakeQueue() {
  const sent: IngestMessage[] = [];
  const queue = {
    send: async (body: IngestMessage) => void sent.push(body),
    sendBatch: async (batch: { body: IngestMessage }[]) => void sent.push(...batch.map((m) => m.body)),
  } as unknown as Queue;
  return { queue, sent };
}

async function setup() {
  const tenant = await seedTenant();
  const { queue, sent } = fakeQueue();
  const call = async (method: string, route: string, body?: string) => {
    const request = new Request(`https://build40for40.com/day35/api${route}`, { method, body });
    return (await handleImport(request, route, { DB: env.DB, INGEST: queue }, tenant.tenantId))!;
  };
  const importLines = async (body: string) => (await (await call("POST", "/import", body)).json()) as ImportReport;
  return { ...tenant, sent, call, importLines };
}

const count = (db: SeededTenant["db"], table: string) =>
  db.first<{ n: number }>(`SELECT count(*) AS n FROM ${table} WHERE tenant_id = ?1`).then((r) => r!.n);

describe("POST /import", () => {
  it("stores a valid asset and audience member with everything that hangs off them, and queues both", async () => {
    const { db, tenantId, sent, importLines } = await setup();
    const snapshot = { captured_at: "2026-12-02T09:00:00Z", views: 40 };
    const report = await importLines(
      jsonl(asset({ views: 50, metrics_updated_at: "2026-12-03T09:00:00Z", metric_snapshots: [snapshot] }), member()),
    );

    expect(report).toMatchObject({ ok: true, accepted: { asset: 1, audience_member: 1 }, unchanged: { asset: 0, audience_member: 0 }, rejected: 0, enqueued: 2 });
    expect(sent).toEqual([
      { type: "asset", tenantId, assetId: "fake:ep1" },
      { type: "audience", tenantId, audienceMemberId: "crm:1" },
    ]);

    const stored = await db.first<AssetRow>("SELECT * FROM assets WHERE tenant_id = ?1 AND id = 'fake:ep1'");
    expect(stored).toMatchObject({ title: "A Fake Episode", show: "test_show", views: 50, needs_review: 0, keywords: '["seed round"]' });
    expect(await db.all("SELECT ordinal, summary FROM asset_moments WHERE tenant_id = ?1")).toEqual([{ ordinal: 0, summary: "The pretend raise" }]);
    expect(await db.all("SELECT moment_id, topic_id FROM moment_topics WHERE tenant_id = ?1")).toEqual([{ moment_id: "fake:ep1#0", topic_id: "fundraising" }]);
    expect(await db.all("SELECT topic_id, confidence FROM asset_topics WHERE tenant_id = ?1")).toEqual([{ topic_id: "fundraising", confidence: 1 }]);
    expect(await db.all("SELECT name, type, role FROM asset_mentions WHERE tenant_id = ?1 ORDER BY name")).toEqual([
      { name: "Fakeco", type: "company", role: "mentioned" },
      { name: "Pat Example", type: "person", role: "guest" },
      { name: "Sam Sample", type: "person", role: "mentioned" },
    ]);
    expect(await db.all("SELECT captured_at, views, likes FROM metric_snapshots WHERE tenant_id = ?1")).toEqual([{ ...snapshot, likes: null }]);

    const person = await db.first<AudienceMemberRow>("SELECT * FROM audience_members WHERE tenant_id = ?1 AND id = 'crm:1'");
    expect(person).toMatchObject({ segment: "lp", status: "current", relationship_to_tenant: '["lp"]', can_amplify: 0 });
    expect(JSON.parse(person!.segment_fields)).toEqual({
      lp_type: null,
      sectors: ["imaginary robotics"],
      other_fund_commitments: null,
      overlapping_investments: null,
      board_roles: null,
    });
    expect(await db.all("SELECT topic_id, source FROM audience_topics WHERE tenant_id = ?1")).toEqual([{ topic_id: "deeptech", source: "declared" }]);
  });

  it("rejects records that use a show, topic or relationship the tenant doesn't have, and keeps the rest", async () => {
    const { db, importLines } = await setup();
    const report = await importLines(
      jsonl(
        asset(),
        asset({ id: "fake:ep2", show: "not_our_show" }),
        asset({ id: "fake:ep3", topics: [{ topic: "astrology", confidence: 1 }] }),
        member({ relationship_to_tenant: ["rival"] }),
      ),
    );

    expect(report).toMatchObject({ ok: false, accepted: { asset: 1, audience_member: 0 }, rejected: 3 });
    expect(report.errors.map((e) => [e.line, e.issues[0]!.path])).toEqual([
      [2, "show"],
      [3, "topics"],
      [4, "relationship_to_tenant"],
    ]);
    expect(await count(db, "assets")).toBe(1);
    expect(await count(db, "audience_members")).toBe(0);
  });

  it("reports a line that breaks the contract with its line number", async () => {
    const { importLines } = await setup();
    const report = await importLines(`${jsonl(asset())}\n{ not json\n${JSON.stringify(asset({ id: "fake:ep2", kind: "podcast" }))}`);
    expect(report.errors.map((e) => e.line)).toEqual([2, 3]);
    expect(report.accepted.asset).toBe(1);
  });

  it("changes nothing and queues nothing when the same file comes in again", async () => {
    const { db, sent, importLines } = await setup();
    const body = jsonl(asset(), member());
    await importLines(body);
    const before = await db.first<AssetRow>("SELECT updated_at FROM assets WHERE tenant_id = ?1");
    sent.length = 0;

    const again = await importLines(body);
    expect(again).toMatchObject({ ok: true, accepted: { asset: 0, audience_member: 0 }, unchanged: { asset: 1, audience_member: 1 }, enqueued: 0 });
    expect(sent).toEqual([]);
    expect(await db.first<AssetRow>("SELECT updated_at FROM assets WHERE tenant_id = ?1")).toEqual(before);
  });

  it("queues an asset again when its text changes, but not for a metrics-only update", async () => {
    const { db, tenantId, sent, importLines } = await setup();
    await importLines(jsonl(asset()));
    await db.run("UPDATE asset_mentions SET audience_member_id = 'crm:9' WHERE tenant_id = ?1 AND name = 'Pat Example'");
    sent.length = 0;

    const metrics = await importLines(jsonl(asset({ views: 1_000, metrics_updated_at: "2026-12-10T09:00:00Z" })));
    expect(metrics).toMatchObject({ accepted: { asset: 1 }, enqueued: 0 });
    expect(sent).toEqual([]);

    const edited = await importLines(jsonl(asset({ text: "Welcome back to a show that still does not exist.", views: 1_000, metrics_updated_at: "2026-12-10T09:00:00Z" })));
    expect(edited).toMatchObject({ accepted: { asset: 1 }, enqueued: 1 });
    expect(sent).toEqual([{ type: "asset", tenantId, assetId: "fake:ep1" }]);
    expect(await db.first("SELECT audience_member_id FROM asset_mentions WHERE tenant_id = ?1 AND name = 'Pat Example'")).toEqual({ audience_member_id: "crm:9" });
  });

  it("accepts a derivative whose parent came in an earlier run", async () => {
    const { importLines } = await setup();
    await importLines(jsonl(asset()));
    const short = asset({ id: "fake:short1", kind: "short", url: "https://example.com/shorts/1", parent_id: "fake:ep1" });
    expect(await importLines(jsonl(short))).toMatchObject({ ok: true, accepted: { asset: 1 } });
    expect(await importLines(jsonl({ ...short, id: "fake:short2", parent_id: "fake:nowhere" }))).toMatchObject({ ok: false, rejected: 1 });
  });

  it("refuses an empty body and more than 500 records", async () => {
    const { call } = await setup();
    expect((await call("POST", "/import", "\n")).status).toBe(400);
    expect((await call("POST", "/import", Array(501).fill("{}").join("\n"))).status).toBe(413);
  });
});

describe("DELETE /assets/:id and /audience/:id", () => {
  it("removes an asset with its moments and topics, and queues the delete", async () => {
    const { db, tenantId, sent, call, importLines } = await setup();
    await importLines(jsonl(asset()));
    sent.length = 0;

    expect((await call("DELETE", `/assets/${encodeURIComponent("fake:ep1")}`)).status).toBe(204);
    expect(sent).toEqual([{ type: "delete", tenantId, assetId: "fake:ep1" }]);
    for (const table of ["assets", "asset_moments", "moment_topics", "asset_topics", "asset_mentions"]) expect(await count(db, table)).toBe(0);

    expect((await call("DELETE", "/assets/fake:ep1")).status).toBe(404);
    expect(sent).toHaveLength(1);
  });

  it("removes an audience member, unlinks their mentions and queues the delete", async () => {
    const { db, tenantId, sent, call, importLines } = await setup();
    await importLines(jsonl(asset(), member()));
    await db.run("UPDATE asset_mentions SET audience_member_id = 'crm:1' WHERE tenant_id = ?1 AND name = 'Pat Example'");
    sent.length = 0;

    expect((await call("DELETE", "/audience/crm:1")).status).toBe(204);
    expect(sent).toEqual([{ type: "delete", tenantId, audienceMemberId: "crm:1" }]);
    expect(await count(db, "audience_members")).toBe(0);
    expect(await count(db, "audience_topics")).toBe(0);
    expect(await db.first("SELECT count(*) AS n FROM asset_mentions WHERE tenant_id = ?1 AND audience_member_id IS NOT NULL")).toEqual({ n: 0 });
  });
});

describe("the tenant vocabulary", () => {
  it("replaces a list, reads it back and validates imports against it", async () => {
    const { call, importLines } = await setup();
    const shows = [
      { id: "test_show", label: "The Test Show, Renamed", language: "en" },
      { id: "new_show", label: "A New Show", language: "other" },
    ];
    const put = await call("PUT", "/vocabulary/shows", JSON.stringify(shows));
    expect(await put.json()).toEqual({ shows: 2 });

    const vocabulary = (await (await call("GET", "/vocabulary")).json()) as Vocabulary;
    expect(vocabulary.shows).toEqual([shows[1], shows[0]]);
    expect(vocabulary.topics.map((t) => t.id)).toEqual(["deeptech", "fundraising"]);
    expect(vocabulary.relationships).toHaveLength(3);
    expect(vocabulary.topic_list_version).toBe(1);

    expect(await importLines(jsonl(asset({ show: "le_test" })))).toMatchObject({ rejected: 1 });
    expect(await importLines(jsonl(asset({ show: "new_show" })))).toMatchObject({ ok: true });
  });

  it("replaces topics and relationships in the seed file shape", async () => {
    const { call } = await setup();
    const topic = (id: string, parent_id: string | null) => ({ id, parent_id, label_en: id, label_fr: id, belongs: `Things about ${id}.`, not_belongs: null });
    const topics = [topic("fundraising", null), topic("seed_rounds", "fundraising")];
    expect((await call("PUT", "/vocabulary/topics", JSON.stringify(topics))).status).toBe(200);
    expect((await call("PUT", "/vocabulary/relationships", JSON.stringify([{ id: "none", label: "None" }]))).status).toBe(200);

    const vocabulary = (await (await call("GET", "/vocabulary")).json()) as Vocabulary;
    expect(vocabulary.topics).toEqual(topics);
    expect(vocabulary.relationships).toEqual([{ id: "none", label: "None" }]);
  });

  it("raises the topic list version when topics are added, and lists assets tagged against an older one", async () => {
    const { call, importLines } = await setup();
    const topics = [
      { id: "fundraising", parent_id: null, label_en: "Fundraising", label_fr: "Levée de fonds", belongs: "Raising money.", not_belongs: null },
      { id: "seed_rounds", parent_id: "fundraising", label_en: "Seed rounds", label_fr: "Amorçage", belongs: "First priced rounds.", not_belongs: null },
    ];
    await call("PUT", "/vocabulary/topics", JSON.stringify(topics));
    await call("PUT", "/vocabulary/topics", JSON.stringify(topics));
    expect(((await (await call("GET", "/vocabulary")).json()) as Vocabulary).topic_list_version).toBe(2);

    expect(await importLines(jsonl(asset()))).toMatchObject({ ok: true, needsRetag: ["fake:ep1"] });
    expect(await importLines(jsonl(asset({ id: "fake:ep2", topic_list_version: 2 })))).toMatchObject({ ok: true, needsRetag: [] });
    expect(await importLines(jsonl(asset({ id: "fake:ep3", topic_list_version: 3 })))).toMatchObject({ ok: false, rejected: 1 });
  });

  it("stores sub-values and checks records against them", async () => {
    const { db, call, importLines } = await setup();
    const subKinds = [{ id: "trailer", parent: "short", label: "Trailer" }];
    expect(await (await call("PUT", "/vocabulary/sub-kinds", JSON.stringify(subKinds))).json()).toEqual({ "sub-kinds": 1 });
    await call("PUT", "/vocabulary/sub-segments", JSON.stringify([{ id: "family_office", parent: "lp", label: "Family office" }]));
    expect(((await (await call("GET", "/vocabulary")).json()) as Vocabulary).sub_kinds).toEqual(subKinds);

    const report = await importLines(
      jsonl(
        asset({ id: "fake:t1", kind: "short", sub_kind: "trailer", moments: [] }),
        asset({ id: "fake:t2", sub_kind: "trailer" }),
        member({ sub_segment: "family_office" }),
      ),
    );
    expect(report).toMatchObject({ accepted: { asset: 1, audience_member: 1 }, rejected: 1 });
    expect(report.errors[0]).toMatchObject({ line: 2, issues: [{ path: "sub_kind" }] });
    expect(await db.first("SELECT sub_kind FROM assets WHERE tenant_id = ?1")).toEqual({ sub_kind: "trailer" });
    expect(await db.first("SELECT sub_segment FROM audience_members WHERE tenant_id = ?1")).toEqual({ sub_segment: "family_office" });
  });

  it("refuses a list with duplicate ids or the wrong shape", async () => {
    const { call } = await setup();
    const twice = [
      { id: "lp", label: "LP" },
      { id: "lp", label: "LP again" },
    ];
    expect((await call("PUT", "/vocabulary/relationships", JSON.stringify(twice))).status).toBe(400);
    expect((await call("PUT", "/vocabulary/shows", JSON.stringify([{ id: "Bad Id", label: "x", language: "en" }]))).status).toBe(400);
    expect((await call("PUT", "/vocabulary/shows", "not json")).status).toBe(400);
    expect((await call("PUT", "/vocabulary/sub-kinds", JSON.stringify([{ id: "trailer", parent: "podcast", label: "Trailer" }]))).status).toBe(400);
    expect((await call("PUT", "/vocabulary/toString", "[]")).status).toBe(404);
  });
});
