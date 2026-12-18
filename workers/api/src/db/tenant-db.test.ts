import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { seedTenant } from "../test/seed.ts";
import type { AudienceMemberRow, TopicRow } from "./rows.ts";
import { forTenant } from "./tenant-db.ts";

describe("TenantDb", () => {
  it("refuses a statement that doesn't bind the tenant as ?1", () => {
    const db = forTenant(env.DB, "org_any");
    expect(() => db.prepare("SELECT * FROM topics")).toThrow(/Unscoped/);
    expect(() => db.prepare("SELECT * FROM topics WHERE tenant_id = ?12")).toThrow(/Unscoped/);
  });

  it("refuses an empty tenant id", () => {
    expect(() => forTenant(env.DB, "")).toThrow();
  });

  it("only sees its own tenant's rows", async () => {
    const a = await seedTenant("Fund A");
    const b = await seedTenant("Fund B");
    await a.db.run("INSERT INTO topics (tenant_id, id, label_en, label_fr, belongs) VALUES (?1, ?2, 'Only A', 'Seulement A', 'A')", "only_a");

    const topics = (t: typeof a) => t.db.all<TopicRow>("SELECT * FROM topics WHERE tenant_id = ?1 ORDER BY id");
    expect((await topics(a)).map((t) => t.id)).toEqual(["deeptech", "fundraising", "only_a"]);
    expect((await topics(b)).map((t) => t.id)).toEqual(["deeptech", "fundraising"]);
  });
});

describe("the store schema", () => {
  it("finds chunks without accents and keeps the index in step with edits", async () => {
    const { db } = await seedTenant();
    await db.batch([
      db.prepare("INSERT INTO works (tenant_id, id, kind, title, language) VALUES (?1, 'w1', 'episode', 'Épisode 1', 'fr')"),
      db.prepare(
        `INSERT INTO chunks (tenant_id, id, work_id, ordinal, kind, text, char_start, char_end, position, timing, summary)
         VALUES (?1, 'c1', 'w1', 0, 'passage', 'Le réseau des fondateurs', 0, 24, 0, 'none', 'Une levée difficile')`,
      ),
    ]);
    const hits = (query: string) =>
      db.all<{ id: string }>(
        "SELECT c.id FROM chunks_fts JOIN chunks c ON c.seq = chunks_fts.rowid WHERE chunks_fts MATCH ?2 AND c.tenant_id = ?1",
        query,
      );

    expect(await hits("reseau")).toEqual([{ id: "c1" }]);
    await db.run("UPDATE chunks SET summary = 'Un pivot' WHERE tenant_id = ?1 AND id = 'c1'");
    expect(await hits("levee")).toEqual([]);
    expect(await hits("pivot")).toEqual([{ id: "c1" }]);
  });

  it("indexes an audience member's segment fields for full-text search", async () => {
    const { db } = await seedTenant();
    await db.run(
      `INSERT INTO audience_members (tenant_id, id, segment, consent, contract_version, role, segment_fields)
       VALUES (?1, 'm1', 'journalist_pr', 'unknown', '0.3', 'Editor', ?2)`,
      JSON.stringify({ outlet: "The Fake Gazette", beat: ["énergie", "climate"] }),
    );

    const found = await db.all<Pick<AudienceMemberRow, "id">>(
      "SELECT m.id FROM audience_fts JOIN audience_members m ON m.seq = audience_fts.rowid WHERE audience_fts MATCH ?2 AND m.tenant_id = ?1",
      "energie gazette",
    );
    expect(found).toEqual([{ id: "m1" }]);
  });

  it("deletes an asset's moments and topics with it", async () => {
    const { db } = await seedTenant();
    await db.batch([
      db.prepare(
        `INSERT INTO assets (tenant_id, id, title, kind, language, platform, url, published_at, timeliness, tagged_by, tag_confidence, contract_version)
         VALUES (?1, 'a1', 'Fake episode', 'episode', 'en', 'youtube', 'https://example.com/a1', '2026-12-01T09:00:00Z', 'evergreen', 'human', 1, '0.3')`,
      ),
      db.prepare("INSERT INTO asset_topics (tenant_id, asset_id, topic_id) VALUES (?1, 'a1', 'fundraising')"),
      db.prepare("INSERT INTO asset_moments (tenant_id, id, asset_id, ordinal, start_ms, end_ms, summary, clip_worthy) VALUES (?1, 'a1#0', 'a1', 0, 0, 1000, 'Hello', 1)"),
      db.prepare("INSERT INTO moment_topics (tenant_id, moment_id, topic_id, confidence) VALUES (?1, 'a1#0', 'fundraising', 0.9)"),
    ]);

    await db.run("DELETE FROM assets WHERE tenant_id = ?1 AND id = 'a1'");
    const left = await db.first<{ n: number }>(
      "SELECT (SELECT count(*) FROM asset_topics WHERE tenant_id = ?1) + (SELECT count(*) FROM moment_topics WHERE tenant_id = ?1) AS n",
    );
    expect(left?.n).toBe(0);
  });
});
