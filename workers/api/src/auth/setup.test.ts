import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { ensureTenant, forTenant } from "../db/index.ts";
import { createKey, revokeKey } from "../keys/keys.ts";
import { saveAnswer } from "../onboarding/index.ts";
import { seedStore } from "../test/store-fixtures.ts";
import { setupStatus } from "./setup.ts";

describe("setupStatus", () => {
  it("is all zeros for a brand new space", async () => {
    const tenantId = `org_test_${crypto.randomUUID().replaceAll("-", "")}`;
    await ensureTenant(env.DB, tenantId, "Empty Fund");

    expect(await setupStatus(forTenant(env.DB, tenantId))).toEqual({
      answers: 0,
      shows: 0,
      topics: 0,
      relationships: 0,
      assets: 0,
      audience_members: 0,
      api_keys: 0,
    });
  });

  it("counts the tenant's own rows, skipping suggested topics and revoked keys", async () => {
    const { db } = await seedStore();
    await seedStore();
    await db.run("INSERT INTO topics (tenant_id, id, label_en, label_fr, belongs, status) VALUES (?1, 'maybe', 'Maybe', 'Peut-être', 'Not sure yet.', 'suggested')");
    const revoked = await createKey(db, "old");
    await revokeKey(db, revoked.id);
    await saveAnswer(db, "about", "A fund with a podcast");
    await saveAnswer(db, "shows", "   ");

    expect(await setupStatus(db)).toEqual({
      answers: 1,
      shows: 2,
      topics: 2,
      relationships: 3,
      assets: 7,
      audience_members: 3,
      api_keys: 1,
    });
  });
});
