import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import worker from "../index.ts";
import { keyedTenant } from "../test/store-fixtures.ts";
import { ANALYTICS_CRON } from "./collect.ts";
import { insertAsset } from "./test-helpers.ts";

async function fire(cron: string) {
  const waited: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => waited.push(p), passThroughOnException() {} } as unknown as ExecutionContext;
  await worker.scheduled!({ cron, scheduledTime: Date.now(), type: "scheduled", noRetry() {} } as ScheduledController, env as never, ctx);
  await Promise.all(waited);
}

describe("the Cron entry", () => {
  it("collects a batch for every tenant when the analytics Cron fires, and not on the daily one", async () => {
    const t = await keyedTenant();
    await insertAsset(t.db, { id: "sp1", platform: "spotify" });

    await fire("30 4 * * *");
    expect(await t.db.first("SELECT 1 AS n FROM metric_status WHERE tenant_id = ?1")).toBeNull();

    await fire(ANALYTICS_CRON);
    expect(await t.db.first("SELECT outcome, reason FROM metric_status WHERE tenant_id = ?1")).toEqual({ outcome: "not_available", reason: "no_public_numbers" });
    expect(await t.db.first("SELECT trigger FROM metric_runs WHERE tenant_id = ?1")).toEqual({ trigger: "cron" });
  });
});
