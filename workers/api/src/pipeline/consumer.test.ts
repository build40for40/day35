import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { AssetRow, ChunkRow, TenantDb, WorkMatchRow, WorkRow } from "../db/index.ts";
import type { IngestMessage } from "../import/messages.ts";
import { memberVectorId } from "../search/vectors.ts";
import { seedTenant } from "../test/seed.ts";
import { consumeBatch, handleMessage } from "./consumer.ts";
import type { PipelineServices } from "./services.ts";
import {
  fakeJudge,
  fakeServices,
  insertAsset,
  insertMember,
  insertMention,
  insertMoment,
  plainText,
  timedTranscript,
  type FakeServices,
} from "./test-fakes.ts";

const asset = (tenantId: string, assetId: string): IngestMessage => ({ type: "asset", tenantId, assetId });
const run = (services: PipelineServices, message: IngestMessage) => handleMessage(env.DB, services, message);

const workOf = async (db: TenantDb, assetId: string) =>
  (await db.first<Pick<AssetRow, "work_id">>("SELECT work_id FROM assets WHERE tenant_id = ?1 AND id = ?2", assetId))!.work_id;
const chunksOf = (db: TenantDb, workId: string) =>
  db.all<ChunkRow & { tagged_at: string | null }>("SELECT * FROM chunks WHERE tenant_id = ?1 AND work_id = ?2 ORDER BY ordinal", workId);
const topicsOf = (db: TenantDb, chunkId: string) =>
  db.all<{ topic_id: string; score: number; source: string }>(
    "SELECT topic_id, score, source FROM chunk_topics WHERE tenant_id = ?1 AND chunk_id = ?2 ORDER BY topic_id",
    chunkId,
  );
const skips = (services: FakeServices) => services.logs.filter((l) => l.event === "step_skipped").map((l) => l.fields.step);

const sameEpisode = fakeJudge({
  match: () => ({ same_content: 0.95, same_guest: 0.9, clip_of: 0.05 }),
  topics: (passage, topic) => (topic === "fundraising" && /raised/.test(passage) ? 0.9 : 0.1),
});

describe("asset messages", () => {
  it("links two platform copies into one work with one set of chunks", async () => {
    const { tenantId, db } = await seedTenant();
    const services = fakeServices({ judge: sameEpisode });
    await insertAsset(db, { id: "yt-1", platform: "youtube", text: plainText(6) });
    await run(services, asset(tenantId, "yt-1"));
    await insertAsset(db, { id: "sp-1", platform: "spotify", published_at: "2026-12-02T00:00:00Z", text: "Short show notes." });
    await run(services, asset(tenantId, "sp-1"));

    const workId = await workOf(db, "yt-1");
    expect(await workOf(db, "sp-1")).toBe(workId);
    const match = await db.first<WorkMatchRow>("SELECT * FROM work_matches WHERE tenant_id = ?1 AND asset_id = 'sp-1'");
    expect(match).toMatchObject({ candidate_asset_id: "yt-1", decision: "linked", decided_by: "code", same_content: 0.95 });

    const work = await db.first<WorkRow & { source_asset_id: string }>("SELECT * FROM works WHERE tenant_id = ?1 AND id = ?2", workId);
    expect(work?.source_asset_id).toBe("yt-1");
    expect(await db.first<{ n: number }>("SELECT count(*) AS n FROM works WHERE tenant_id = ?1")).toEqual({ n: 1 });
    const chunks = await chunksOf(db, workId!);
    expect(chunks.length).toBeGreaterThan(1);
    expect(services.vectors.ids(tenantId)).toEqual(chunks.map((c) => `c:${c.id}`).sort());
  });

  it("gives a clip's work the episode's work as its parent", async () => {
    const { tenantId, db } = await seedTenant();
    const services = fakeServices({ judge: fakeJudge({ match: () => ({ same_content: 0.5, same_guest: 0.9, clip_of: 0.92 }) }) });
    await insertAsset(db, { id: "ep", kind: "episode", text: plainText(6) });
    await run(services, asset(tenantId, "ep"));
    await insertAsset(db, { id: "clip", kind: "short", platform: "tiktok", episode_number: null, text: null });
    await run(services, asset(tenantId, "clip"));

    const clipWork = await db.first<WorkRow>("SELECT * FROM works WHERE tenant_id = ?1 AND id = ?2", await workOf(db, "clip"));
    expect(clipWork?.parent_work_id).toBe(await workOf(db, "ep"));
    expect(clipWork?.id).not.toBe(await workOf(db, "ep"));
  });

  it("chunks a text without timestamps and gives every chunk a generated summary, TypeSafe topics and a vector", async () => {
    const { tenantId, db } = await seedTenant();
    const services = fakeServices({ judge: sameEpisode });
    await insertAsset(db, { id: "news", kind: "email_digest", platform: "newsletter", text: plainText(8), timeliness: "timely" });
    await run(services, asset(tenantId, "news"));

    const chunks = await chunksOf(db, (await workOf(db, "news"))!);
    expect(chunks.every((c) => c.timing === "none" && c.start_ms === null && c.moment_id === null)).toBe(true);
    expect(chunks.every((c) => c.summary_source === "generated" && c.summary && c.tagged_at && c.embedded_at)).toBe(true);
    expect(services.summariseCalls).toHaveLength(1);

    const raised = chunks.find((c) => /raised/.test(c.text))!;
    expect(await topicsOf(db, raised.id)).toEqual([{ topic_id: "fundraising", score: 0.9, source: "typesafe" }]);
    expect(services.vectors.metadata(`c:${raised.id}`)).toEqual({
      type: "chunk",
      show: "test_show",
      kind: "email_digest",
      language: "en",
      timeliness: "timely",
      topic: "fundraising",
      published_at: Date.parse("2026-12-01T00:00:00Z") / 1000,
    });
  });

  it("gives chunks inside a moment its summary and topics, and asks the models only about the rest", async () => {
    const { tenantId, db } = await seedTenant();
    const services = fakeServices();
    await insertAsset(db, { id: "ep", text: timedTranscript(40) });
    const momentId = await insertMoment(db, "ep", 0, {
      start_ms: 0,
      end_ms: 600_000,
      summary: "How the first fund got going.",
      topics: [["fundraising", 0.8]],
    });
    await run(services, asset(tenantId, "ep"));

    const chunks = await chunksOf(db, (await workOf(db, "ep"))!);
    const inside = chunks.filter((c) => c.moment_id === momentId);
    expect(inside.length).toBeGreaterThan(0);
    for (const chunk of inside) {
      expect(chunk).toMatchObject({ summary: "How the first fund got going.", summary_source: "moment" });
      expect(await topicsOf(db, chunk.id)).toEqual([{ topic_id: "fundraising", score: 0.8, source: "moment" }]);
    }
    const outside = chunks.filter((c) => c.moment_id === null);
    expect(services.summariseCalls.flatMap((c) => c.ordinals)).toEqual(outside.map((c) => c.ordinal));
  });

  it("resolves mentions to audience members by LinkedIn URL, then by exact name", async () => {
    const { tenantId, db } = await seedTenant();
    await insertMember(db, { id: "m-jo", name: "Jo Example", linkedin_url: "https://www.linkedin.com/in/jo-example/" });
    await insertMember(db, { id: "m-sam", name: "Sam Sample" });
    await insertAsset(db, { id: "ep" });
    await insertMention(db, "ep", "linkedin.com/in/Jo-Example");
    await insertMention(db, "ep", "sam sample", "guest");
    await insertMention(db, "ep", "Nobody Known");
    await run(fakeServices(), asset(tenantId, "ep"));

    const links = await db.all<{ name: string; audience_member_id: string | null }>(
      "SELECT name, audience_member_id FROM asset_mentions WHERE tenant_id = ?1 ORDER BY name",
    );
    expect(links).toEqual([
      { name: "Nobody Known", audience_member_id: null },
      { name: "linkedin.com/in/Jo-Example", audience_member_id: "m-jo" },
      { name: "sam sample", audience_member_id: "m-sam" },
    ]);
  });

  it("is safe to rerun: the same rows and vectors, and no new model calls", async () => {
    const { tenantId, db } = await seedTenant();
    const judge = fakeJudge();
    const services = fakeServices({ judge });
    await insertAsset(db, { id: "ep", text: plainText(6) });
    await run(services, asset(tenantId, "ep"));
    const before = await chunksOf(db, (await workOf(db, "ep"))!);
    const calls = { topics: judge.topicCalls, summaries: services.summariseCalls.length, embeds: services.embedCalls.length };

    await run(services, asset(tenantId, "ep"));
    expect(await chunksOf(db, (await workOf(db, "ep"))!)).toEqual(before);
    expect({ topics: judge.topicCalls, summaries: services.summariseCalls.length, embeds: services.embedCalls.length }).toEqual(calls);
    expect(services.vectors.deleted).toEqual([]);
  });

  it("rechunks when the text changes, deleting the old vectors first", async () => {
    const { tenantId, db } = await seedTenant();
    const services = fakeServices();
    await insertAsset(db, { id: "ep", text: plainText(8) });
    await run(services, asset(tenantId, "ep"));
    const oldIds = (await chunksOf(db, (await workOf(db, "ep"))!)).map((c) => `c:${c.id}`);

    await insertAsset(db, { id: "ep", text: plainText(2) });
    await run(services, asset(tenantId, "ep"));
    const fresh = await chunksOf(db, (await workOf(db, "ep"))!);
    expect(services.vectors.deleted).toEqual(oldIds);
    expect(fresh.length).toBeLessThan(oldIds.length);
    expect(services.vectors.ids(tenantId)).toEqual(fresh.map((c) => `c:${c.id}`).sort());
  });
});

describe("missing keys", () => {
  it("without TypeSafe, groups by show, episode number and kind family and leaves chunk topics untagged", async () => {
    const { tenantId, db } = await seedTenant();
    const services = fakeServices({ judge: null });
    await insertAsset(db, { id: "yt", platform: "youtube", text: plainText(6) });
    await insertAsset(db, { id: "sp", platform: "spotify", published_at: "2026-11-01T00:00:00Z" });
    await insertAsset(db, { id: "post", kind: "post", platform: "linkedin" });
    for (const id of ["yt", "sp", "post"]) await run(services, asset(tenantId, id));

    expect(await workOf(db, "sp")).toBe(await workOf(db, "yt"));
    expect(await workOf(db, "post")).not.toBe(await workOf(db, "yt"));
    expect(await db.first("SELECT * FROM work_matches WHERE tenant_id = ?1")).toBeNull();
    const chunks = await chunksOf(db, (await workOf(db, "yt"))!);
    expect(chunks.every((c) => c.tagged_at === null && c.summary && c.embedded_at)).toBe(true);
    expect(skips(services)).toContain("chunk_topics");
  });

  it("without Anthropic, leaves generated summaries null and still embeds", async () => {
    const { tenantId, db } = await seedTenant();
    const services = fakeServices({ summarise: null });
    await insertAsset(db, { id: "ep", text: plainText(6) });
    await run(services, asset(tenantId, "ep"));

    const chunks = await chunksOf(db, (await workOf(db, "ep"))!);
    expect(chunks.every((c) => c.summary === null && c.summary_source === null && c.embedded_at)).toBe(true);
    expect(skips(services)).toEqual(["summaries"]);
  });

  it("without Voyage, keeps the chunks with embedded_at null and writes no vectors", async () => {
    const { tenantId, db } = await seedTenant();
    const services = fakeServices({ embed: null });
    await insertAsset(db, { id: "ep", text: plainText(6) });
    await run(services, asset(tenantId, "ep"));

    const chunks = await chunksOf(db, (await workOf(db, "ep"))!);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.embedded_at === null && c.summary)).toBe(true);
    expect(services.vectors.ids(tenantId)).toEqual([]);
    expect(skips(services)).toEqual(["embed_chunks"]);
  });
});

describe("delete messages", () => {
  it("rebuilds a work from the copy it has left, then drops it with its vectors when none are left", async () => {
    const { tenantId, db } = await seedTenant();
    const services = fakeServices({ judge: sameEpisode });
    await insertAsset(db, { id: "yt", text: plainText(6) });
    await insertAsset(db, { id: "sp", platform: "spotify", text: "Show notes for the fake episode." });
    await run(services, asset(tenantId, "yt"));
    await run(services, asset(tenantId, "sp"));
    const workId = (await workOf(db, "yt"))!;

    await db.run("DELETE FROM assets WHERE tenant_id = ?1 AND id = 'yt'");
    await run(services, { type: "delete", tenantId, assetId: "yt" });
    const work = await db.first<{ source_asset_id: string }>("SELECT source_asset_id FROM works WHERE tenant_id = ?1 AND id = ?2", workId);
    expect(work?.source_asset_id).toBe("sp");
    expect(await chunksOf(db, workId)).toHaveLength(1);
    expect(services.vectors.ids(tenantId)).toEqual([`c:${workId}#0`]);

    await db.run("DELETE FROM assets WHERE tenant_id = ?1 AND id = 'sp'");
    await run(services, { type: "delete", tenantId, assetId: "sp" });
    expect(await db.first("SELECT * FROM works WHERE tenant_id = ?1")).toBeNull();
    expect(await chunksOf(db, workId)).toEqual([]);
    expect(services.vectors.ids(tenantId)).toEqual([]);
  });

  it("drops a deleted member's vector", async () => {
    const { tenantId, db } = await seedTenant();
    const services = fakeServices();
    await insertMember(db, { id: "m-1", name: "Jo Example" });
    await run(services, { type: "audience", tenantId, audienceMemberId: "m-1" });
    const vectorId = await memberVectorId(tenantId, "m-1");
    expect(services.vectors.ids(tenantId)).toEqual([vectorId]);
    expect(await db.first("SELECT vector_id FROM audience_members WHERE tenant_id = ?1 AND id = 'm-1'")).toEqual({ vector_id: vectorId });

    await db.run("DELETE FROM audience_members WHERE tenant_id = ?1 AND id = 'm-1'");
    await run(services, { type: "delete", tenantId, audienceMemberId: "m-1" });
    expect(services.vectors.ids(tenantId)).toEqual([]);
  });
});

describe("consumeBatch", () => {
  function fakeBatch(bodies: IngestMessage[]) {
    const outcome: Record<string, string> = {};
    const messages = bodies.map((body, i) => ({
      id: `msg-${i}`,
      body,
      attempts: 1,
      timestamp: new Date(),
      ack: () => (outcome[`msg-${i}`] = "ack"),
      retry: (options?: { delaySeconds?: number }) => (outcome[`msg-${i}`] = `retry ${options?.delaySeconds}`),
    }));
    return { batch: { queue: "day35-ingest", messages } as unknown as MessageBatch<IngestMessage>, outcome };
  }

  it("acks done and permanently failed messages, and retries transient failures", async () => {
    const { tenantId, db } = await seedTenant();
    await insertAsset(db, { id: "ok", text: plainText(6) });
    await insertAsset(db, { id: "flaky", text: plainText(6) });
    const services = fakeServices({
      embed: async (texts) => {
        if (texts.some((t) => t.includes("flaky"))) throw Object.assign(new Error("rate limited"), { status: 429 });
        return texts.map(() => [1, 0, 0]);
      },
    });
    await db.run("UPDATE assets SET title = 'flaky title' WHERE tenant_id = ?1 AND id = 'flaky'");

    const { batch, outcome } = fakeBatch([
      asset(tenantId, "ok"),
      asset(tenantId, "flaky"),
      asset(tenantId, "missing"),
      { type: "nonsense", tenantId } as unknown as IngestMessage,
    ]);
    await consumeBatch(batch, env.DB, services);
    expect(outcome).toEqual({ "msg-0": "ack", "msg-1": "retry 60", "msg-2": "ack", "msg-3": "ack" });
  });

  it("acks when an outside service refuses for good, leaving the step for the daily run", async () => {
    const { tenantId, db } = await seedTenant();
    await insertAsset(db, { id: "ep", text: plainText(6) });
    const services = fakeServices({ embed: async () => Promise.reject(Object.assign(new Error("bad key"), { status: 401 })) });
    const { batch, outcome } = fakeBatch([asset(tenantId, "ep")]);
    await consumeBatch(batch, env.DB, services);

    expect(outcome).toEqual({ "msg-0": "ack" });
    expect((await chunksOf(db, (await workOf(db, "ep"))!)).every((c) => c.embedded_at === null)).toBe(true);
    expect(services.logs.some((l) => l.event === "step_failed" && l.fields.step === "embed_chunks")).toBe(true);
  });
});
