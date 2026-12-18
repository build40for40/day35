import { describe, expect, it } from "vitest";
import { call, daysAgo, keyedTenant, seedStore } from "../test/store-fixtures.ts";
import type { AssetDetail, AssetSummary } from "./assets.ts";
import type { MemberDetail, MemberSummary } from "./audience.ts";
import type { Gaps } from "./gaps.ts";
import type { RelatedWork } from "./related.ts";
import type { MatchReview } from "./reviews.ts";
import type { TopicRecord } from "./topics.ts";
import type { WorkSummary } from "./works.ts";

const read = <T>(response: Response) => response.json() as Promise<T>;

describe("assets", () => {
  it("lists assets with filters", async () => {
    const { key } = await seedStore();
    const all = await read<{ assets: AssetSummary[] }>(await call(key, "GET", "/assets"));
    expect(all.assets.map((a) => a.id)).toEqual(["w4-spotify", "w3-youtube", "w2-short", "w2-spotify", "w2-youtube", "w1-spotify", "w1-youtube"]);

    const spotify = await read<{ assets: AssetSummary[] }>(await call(key, "GET", "/assets?platform=spotify&topic=deeptech"));
    expect(spotify.assets.map((a) => a.id)).toEqual(["w4-spotify", "w2-spotify"]);

    const top = await read<{ assets: AssetSummary[] }>(await call(key, "GET", "/assets?top_decile=true"));
    expect(top.assets).toMatchObject([{ id: "w1-youtube", top_decile: true, topics: ["fundraising"], views: 120000 }]);

    expect((await call(key, "GET", "/assets?platform=myspace")).status).toBe(400);
  });

  it("gets one asset with its work, derivatives, moments and metric history", async () => {
    const { key } = await seedStore();
    const asset = await read<AssetDetail>(await call(key, "GET", "/assets/w2-youtube"));
    expect(asset).toMatchObject({
      id: "w2-youtube",
      missing_derivatives: ["short"],
      topics: [{ id: "deeptech", confidence: 1 }],
      work: { id: "w2", platforms: [{ id: "w2-spotify" }] },
      derivatives: [{ id: "w2-short", platform: "tiktok" }],
      moments: [{ id: "w2-youtube#0", clip_worthy: true, topics: [{ id: "deeptech", confidence: 0.9 }] }],
      metric_history: [{ views: 900 }, { views: 2400 }],
      mentions: [{ name: "Sophie Sample", audience_member_id: "m-sophie" }],
    });
    expect(asset).not.toHaveProperty("text");
    expect(asset).not.toHaveProperty("tenant_id");

    const short = await read<AssetDetail>(await call(key, "GET", "/assets/w2-short"));
    expect(short.parent?.id).toBe("w2-youtube");
    expect((await call(key, "GET", "/assets/nope")).status).toBe(404);
  });

  it("lets a person fix tags, with history", async () => {
    const { key } = await seedStore();
    const response = await call(key, "PATCH", "/assets/w3-youtube", { topics: [{ id: "deeptech" }], by: "host" });
    expect(response.status).toBe(200);
    const asset = await read<AssetDetail>(response);
    expect(asset).toMatchObject({
      tagged_by: "human",
      needs_review: false,
      tag_confidence: 1,
      topics: [{ id: "deeptech", confidence: 1 }],
      tag_history: [{ by: "host", removed: ["fundraising"], added: [], moment_id: null }],
    });
  });

  it("flags an agent's unsure tags for review and refuses unknown topics", async () => {
    const { key } = await seedStore();
    const asset = await read<AssetDetail>(
      await call(key, "PATCH", "/assets/w3-youtube", { tagged_by: "agent", topics: [{ id: "deeptech", confidence: 0.6 }] }),
    );
    expect(asset).toMatchObject({ tagged_by: "agent", needs_review: true, tag_confidence: 0.6 });

    const unknown = await call(key, "PATCH", "/assets/w3-youtube", { topics: [{ id: "crypto" }] });
    expect(unknown.status).toBe(400);
    expect((await call(key, "PATCH", "/assets/nope", { topics: [] })).status).toBe(404);
  });
});

describe("works", () => {
  it("finds works missing from a platform their show is usually on", async () => {
    const { key } = await seedStore();
    const { works } = await read<{ works: WorkSummary[] }>(await call(key, "GET", "/works"));
    expect(works.map((w) => [w.id, w.missing_platforms])).toEqual([
      ["w4", ["youtube"]],
      ["w3", ["spotify"]],
      ["w2", []],
      ["w1", []],
    ]);
    const missing = await read<{ works: WorkSummary[] }>(await call(key, "GET", "/works?missing_platform=spotify"));
    expect(missing.works.map((w) => w.id)).toEqual(["w3"]);
    expect(missing.works[0]!.platforms).toMatchObject([{ asset_id: "w3-youtube", platform: "youtube" }]);
  });
});

describe("audience", () => {
  it("lists members with filters", async () => {
    const { key } = await seedStore();
    const all = await read<{ audience: MemberSummary[] }>(await call(key, "GET", "/audience"));
    expect(all.audience.map((m) => m.id)).toEqual(["m-nina", "m-olive", "m-sophie"]);

    const quiet = await read<{ audience: MemberSummary[] }>(await call(key, "GET", "/audience?not_contacted_days=30&consent=opted_in"));
    expect(quiet.audience.map((m) => m.id)).toEqual(["m-nina"]);

    const lps = await read<{ audience: MemberSummary[] }>(await call(key, "GET", "/audience?relationship=lp&topic=fundraising"));
    expect(lps.audience).toMatchObject([{ id: "m-sophie", reach: 4000, can_amplify: true, days_since_contact: 10 }]);
  });

  it("gets one member with topics and mentions", async () => {
    const { key } = await seedStore();
    const member = await read<MemberDetail>(await call(key, "GET", "/audience/m-sophie"));
    expect(member).toMatchObject({
      name: "Sophie Sample",
      topics: [{ id: "fundraising", source: "declared" }],
      mentions: [{ asset_id: "w3-youtube" }, { asset_id: "w2-youtube" }],
      contacts: [],
    });
    expect((await call(key, "GET", "/audience/nope")).status).toBe(404);
  });

  it("logs a contact and never moves last contact back", async () => {
    const { key } = await seedStore();
    const logged = await read<MemberDetail>(
      await call(key, "PATCH", "/audience/m-nina", { channel: "email", note: "Sent the Lab money clip", asset_id: "w3-youtube", by: "host" }),
    );
    expect(logged.days_since_contact).toBe(0);
    expect(logged.contacts).toMatchObject([{ channel: "email", note: "Sent the Lab money clip", asset_id: "w3-youtube", by: "host" }]);

    const older = await read<MemberDetail>(await call(key, "PATCH", "/audience/m-nina", { contacted_at: daysAgo(40) }));
    expect(older.last_contacted_at).toBe(logged.last_contacted_at);
    expect(older.contacts).toHaveLength(2);
  });

  it("refuses to log a contact with someone who opted out", async () => {
    const { key } = await seedStore();
    expect((await call(key, "PATCH", "/audience/m-olive", {})).status).toBe(409);
    expect((await call(key, "PATCH", "/audience/m-sophie", { contacted_at: "2999-01-01T00:00:00Z" })).status).toBe(400);
  });
});

describe("topics", () => {
  it("adds, accepts and rejects topics, raising the list version for active ones", async () => {
    const { key } = await seedStore();
    const before = await read<{ topic_list_version: number; topics: TopicRecord[] }>(await call(key, "GET", "/topics"));
    expect(before.topics.map((t) => [t.id, t.assets])).toEqual([
      ["deeptech", 4],
      ["fundraising", 3],
    ]);

    const climate = { id: "climate", label_en: "Climate", label_fr: "Climat", belongs: "Climate tech and energy.", status: "suggested" };
    expect((await call(key, "POST", "/topics", climate)).status).toBe(201);
    expect((await call(key, "POST", "/topics", climate)).status).toBe(409);
    const quantum = { id: "quantum", parent_id: "deeptech", label_en: "Quantum", label_fr: "Quantique", belongs: "Quantum computing." };
    expect((await call(key, "POST", "/topics", quantum)).status).toBe(201);
    expect((await call(key, "POST", "/topics", { ...quantum, id: "qubits", parent_id: "quantum" })).status).toBe(400);

    const suggested = await read<{ topic_list_version: number; topics: TopicRecord[] }>(await call(key, "GET", "/topics?status=suggested"));
    expect(suggested.topics.map((t) => t.id)).toEqual(["climate"]);
    expect(suggested.topic_list_version).toBe(before.topic_list_version + 1);

    const accepted = await read<TopicRecord>(await call(key, "PATCH", "/topics/climate", { status: "active" }));
    expect(accepted.status).toBe("active");
    expect((await read<{ topic_list_version: number }>(await call(key, "GET", "/topics"))).topic_list_version).toBe(before.topic_list_version + 2);

    expect((await call(key, "DELETE", "/topics/climate")).status).toBe(409);
    await call(key, "POST", "/topics", { ...climate, id: "crypto", label_en: "Crypto" });
    expect((await call(key, "DELETE", "/topics/crypto")).status).toBe(204);
    expect((await call(key, "PATCH", "/topics/crypto", { status: "active" })).status).toBe(404);
  });
});

describe("work match reviews", () => {
  it("lists pairs in review and settles one as linked", async () => {
    const { key, db } = await seedStore();
    const { reviews } = await read<{ reviews: MatchReview[] }>(await call(key, "GET", "/work-matches"));
    expect(reviews).toMatchObject([{ asset: { id: "w4-spotify" }, candidate: { id: "w3-youtube" }, same_content: 0.55, decision: "review" }]);

    const settled = await read<MatchReview>(
      await call(key, "PATCH", "/work-matches", { asset_id: "w4-spotify", candidate_asset_id: "w3-youtube", decision: "linked" }),
    );
    expect(settled).toMatchObject({ decision: "linked", decided_by: "human", asset: { work_id: "w3" } });
    expect(await db.first("SELECT decision, decided_by FROM work_matches WHERE tenant_id = ?1 AND asset_id = 'w4-spotify'")).toEqual({
      decision: "linked",
      decided_by: "human",
    });
    expect((await read<{ reviews: unknown[] }>(await call(key, "GET", "/work-matches"))).reviews).toEqual([]);
  });

  it("settles a pair as separate without moving anything", async () => {
    const { key } = await seedStore();
    const settled = await read<MatchReview>(
      await call(key, "PATCH", "/work-matches", { asset_id: "w4-spotify", candidate_asset_id: "w3-youtube", decision: "separate" }),
    );
    expect(settled).toMatchObject({ decision: "separate", asset: { work_id: "w4" } });
    expect((await call(key, "PATCH", "/work-matches", { asset_id: "w4-spotify", candidate_asset_id: "nope", decision: "linked" })).status).toBe(404);
  });
});

describe("gaps and related", () => {
  it("lists every kind of gap", async () => {
    const { key } = await seedStore();
    const gaps = await read<Gaps>(await call(key, "GET", "/gaps"));
    expect(gaps.missing_platform?.map((w) => w.id)).toEqual(["w4", "w3"]);
    expect(gaps.missing_derivative).toMatchObject([{ id: "w2-youtube", missing_derivatives: ["short"] }]);
    expect(gaps.not_reposted).toMatchObject([{ id: "w1-youtube", last_out_at: "2026-03-01T09:00:00Z" }]);
    expect(gaps.not_contacted?.map((m) => m.id)).toEqual(["m-nina"]);

    const some = await read<Gaps>(await call(key, "GET", "/gaps?types=not_contacted&contact_days=5"));
    expect(Object.keys(some)).toEqual(["not_contacted"]);
    expect(some.not_contacted?.map((m) => m.id)).toEqual(["m-nina", "m-sophie"]);
  });

  it("finds work that shares topics or people", async () => {
    const { key } = await seedStore();
    const { related } = await read<{ related: RelatedWork[] }>(await call(key, "GET", "/related?asset_id=w3-youtube"));
    expect(related.map((r) => [r.id, r.score])).toEqual([
      ["w2", 3],
      ["w1", 1],
      ["w4", 1],
    ]);
    expect(related[0]).toMatchObject({ shared_topics: ["deeptech"], shared_people: ["Sophie Sample"] });

    const forSophie = await read<{ related: RelatedWork[] }>(await call(key, "GET", "/related?audience_member_id=m-sophie"));
    expect(forSophie.related[0]!.id).toBe("w3");
    expect((await call(key, "GET", "/related")).status).toBe(400);
    expect((await call(key, "GET", "/related?asset_id=nope")).status).toBe(404);
  });
});

describe("tenant isolation", () => {
  it("never shows or changes another tenant's store", async () => {
    await seedStore();
    const { key } = await keyedTenant();
    expect((await read<{ assets: unknown[] }>(await call(key, "GET", "/assets"))).assets).toEqual([]);
    expect((await read<{ works: unknown[] }>(await call(key, "GET", "/works"))).works).toEqual([]);
    expect((await read<{ audience: unknown[] }>(await call(key, "GET", "/audience"))).audience).toEqual([]);
    expect((await call(key, "GET", "/assets/w1-youtube")).status).toBe(404);
    expect((await call(key, "PATCH", "/assets/w1-youtube", { topics: [] })).status).toBe(404);
    expect((await call(key, "GET", "/audience/m-sophie")).status).toBe(404);
    expect((await call(key, "PATCH", "/audience/m-sophie", {})).status).toBe(404);
    expect((await read<{ reviews: unknown[] }>(await call(key, "GET", "/work-matches"))).reviews).toEqual([]);
    expect(await read(await call(key, "GET", "/gaps"))).toEqual({ missing_platform: [], missing_derivative: [], not_reposted: [], not_contacted: [] });
  });

  it("answers 401 without a key", async () => {
    for (const path of ["/assets", "/works", "/audience", "/topics", "/work-matches", "/gaps", "/related?asset_id=w1"]) {
      expect((await call(null, "GET", path)).status, path).toBe(401);
    }
  });
});
