import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { memberVectorId } from "../search/vectors.ts";
import { seedTenant } from "../test/seed.ts";
import { handleMessage } from "./consumer.ts";
import { runDaily } from "./cron.ts";
import { fakeServices, insertAsset, insertMember, plainText } from "./test-fakes.ts";

describe("runDaily", () => {
  it("ranks assets by views within their show and kind, and marks the top decile", async () => {
    const { db } = await seedTenant();
    for (let i = 0; i < 11; i++) await insertAsset(db, { id: `ep-${i}`, views: i * 100 });
    await insertAsset(db, { id: "other-show", show: "le_test", views: 5 });
    await insertAsset(db, { id: "post", kind: "post", views: 1 });
    await insertAsset(db, { id: "no-views", views: null });
    await db.run("UPDATE assets SET rank_percentile = 50, top_decile = 1 WHERE tenant_id = ?1 AND id = 'no-views'");
    await runDaily(env.DB, fakeServices());

    const ranks = Object.fromEntries(
      (await db.all<{ id: string; rank_percentile: number | null; top_decile: number | null }>(
        "SELECT id, rank_percentile, top_decile FROM assets WHERE tenant_id = ?1",
      )).map((r) => [r.id, [r.rank_percentile, r.top_decile]]),
    );
    expect(ranks["ep-10"]).toEqual([100, 1]);
    expect(ranks["ep-9"]).toEqual([90, 1]);
    expect(ranks["ep-8"]).toEqual([80, 0]);
    expect(ranks["ep-0"]).toEqual([0, 0]);
    expect(ranks["other-show"]).toEqual([0, 0]);
    expect(ranks["post"]).toEqual([0, 0]);
    expect(ranks["no-views"]).toEqual([null, null]);
  });

  it("embeds the chunks and cards a missing Voyage key left behind", async () => {
    const { tenantId, db } = await seedTenant();
    const offline = fakeServices({ embed: null });
    await insertAsset(db, { id: "ep", text: plainText(6) });
    await insertMember(db, { id: "m-1", name: "Jo Example" });
    await handleMessage(env.DB, offline, { type: "asset", tenantId, assetId: "ep" });
    await handleMessage(env.DB, offline, { type: "audience", tenantId, audienceMemberId: "m-1" });
    expect(await db.first("SELECT count(*) AS n FROM chunks WHERE tenant_id = ?1 AND embedded_at IS NULL")).not.toEqual({ n: 0 });

    const online = fakeServices();
    await runDaily(env.DB, online);
    expect(await db.first("SELECT count(*) AS n FROM chunks WHERE tenant_id = ?1 AND embedded_at IS NULL")).toEqual({ n: 0 });
    const vectorId = await memberVectorId(tenantId, "m-1");
    expect(await db.first("SELECT card_embedded_at IS NOT NULL AS done, vector_id FROM audience_members WHERE tenant_id = ?1")).toEqual({
      done: 1,
      vector_id: vectorId,
    });
    expect(online.vectors.ids(tenantId)).toContain(vectorId);
    expect(online.vectors.ids(tenantId).filter((id) => id.startsWith("c:")).length).toBeGreaterThan(1);
  });
});
