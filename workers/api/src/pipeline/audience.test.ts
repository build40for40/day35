import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { forTenant } from "../db/index.ts";
import { memberVectorId } from "../search/vectors.ts";
import { seedTenant } from "../test/seed.ts";
import { cardText, processAudience } from "./audience.ts";
import { fakeServices, insertAsset, insertMember, insertMention } from "./test-fakes.ts";

describe("cardText", () => {
  it("says who they are, what they care about and where they publish, without contact state", () => {
    const card = cardText(
      {
        name: "Jo Example",
        role: "Partner",
        organisation: "Fake Ventures",
        segment: "partner",
        sub_segment: null,
        city: "Lyon",
        country: "FR",
        languages: '["fr","en"]',
        owned_channels: '[{"type":"newsletter","name":"Deep Notes","audience_size":4000}]',
        segment_fields: '{"partner_type":"other_partner","sectors":["climate","robotics"],"ticket_min":100000}',
      },
      { topics: ["Deep tech"], relationships: ["LP"] },
    );
    expect(card).toBe(
      [
        "Jo Example",
        "Partner at Fake Ventures",
        "Segment: partner",
        "Lyon, FR",
        "Languages: fr, en",
        "Topics: Deep tech",
        "Relationship: LP",
        "Channels: newsletter Deep Notes (4,000)",
        "Partner type: other_partner",
        "Sectors: climate, robotics",
      ].join("\n"),
    );
  });
});

describe("processAudience", () => {
  it("writes the card, embeds it under its member vector id and resolves mentions that name the member", async () => {
    const { tenantId, db } = await seedTenant();
    const services = fakeServices();
    await insertAsset(db, { id: "ep" });
    await insertMention(db, "ep", "Jo Example", "guest");
    await insertMember(db, { id: "m-1", name: "Jo Example", role: "Founder", topics: ["deeptech"], relationship_to_tenant: ["lp"] });
    await processAudience(db, services, "m-1");

    const member = await db.first<{ card_text: string; card_embedded_at: string | null; vector_id: string | null }>(
      "SELECT card_text, card_embedded_at, vector_id FROM audience_members WHERE tenant_id = ?1 AND id = 'm-1'",
    );
    const vectorId = await memberVectorId(tenantId, "m-1");
    expect(member?.card_text).toContain("Topics: Deep tech");
    expect(member?.card_text).toContain("Relationship: LP");
    expect(member?.card_embedded_at).not.toBeNull();
    expect(member?.vector_id).toBe(vectorId);
    expect(services.vectors.ids(tenantId)).toEqual([vectorId]);
    expect(services.vectors.metadata(vectorId)).toEqual({ type: "member" });
    expect(await db.first("SELECT audience_member_id FROM asset_mentions WHERE tenant_id = ?1")).toEqual({ audience_member_id: "m-1" });

    await processAudience(db, services, "m-1");
    expect(services.embedCalls).toHaveLength(1);
  });

  it("keeps two tenants' members with the same id in separate vectors", async () => {
    const mine = await seedTenant();
    const theirs = await seedTenant("Other Fund");
    const services = fakeServices();
    await insertMember(mine.db, { id: "m-1", name: "Jo Example" });
    await insertMember(theirs.db, { id: "m-1", name: "Gus Elsewhere" });
    await processAudience(mine.db, services, "m-1");
    await processAudience(theirs.db, services, "m-1");

    const [myId, theirId] = [await memberVectorId(mine.tenantId, "m-1"), await memberVectorId(theirs.tenantId, "m-1")];
    expect(myId).not.toBe(theirId);
    expect(services.vectors.ids(mine.tenantId)).toEqual([myId]);
    expect(services.vectors.ids(theirs.tenantId)).toEqual([theirId]);
  });

  it("unlinks mentions of a member who was renamed", async () => {
    const { db } = await seedTenant();
    const services = fakeServices();
    await insertAsset(db, { id: "ep" });
    await insertMention(db, "ep", "Jo Example");
    await insertMember(db, { id: "m-1", name: "Jo Example" });
    await processAudience(db, services, "m-1");
    await insertMember(db, { id: "m-1", name: "Joanna Other" });
    await processAudience(db, services, "m-1");

    expect(await db.first("SELECT audience_member_id FROM asset_mentions WHERE tenant_id = ?1")).toEqual({ audience_member_id: null });
    expect(services.embedCalls).toHaveLength(2);
  });

  it("acks a member who was deleted before the message ran", async () => {
    const services = fakeServices();
    await processAudience(forTenant(env.DB, "org_nobody"), services, "gone");
    expect(services.logs).toEqual([{ event: "member_gone", fields: { memberId: "gone" } }]);
  });
});
