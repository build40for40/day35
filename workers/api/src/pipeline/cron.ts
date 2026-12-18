import { forTenant } from "../db/index.ts";
import { embedChunks, embedMembers } from "./embed.ts";
import { recomputeRanks } from "./ranks.ts";
import type { PipelineServices } from "./services.ts";

/** 04:30 UTC: 04:30 in London in winter and 05:30 in summer, both before the 06:00 morning plays. */
export const DAILY_CRON = "30 4 * * *";

const EMBED_LIMIT = 500;

/** For every tenant: recompute ranks, then embed chunks and member cards a missing key or a failed call left unembedded. */
export async function runDaily(d1: D1Database, services: PipelineServices): Promise<void> {
  const { results: tenants } = await d1.prepare("SELECT id FROM tenants ORDER BY id").all<{ id: string }>();
  for (const { id } of tenants) {
    const db = forTenant(d1, id);
    try {
      await recomputeRanks(db);
      const chunks = await embedChunks(db, services, { limit: EMBED_LIMIT });
      const members = await embedMembers(db, services, { limit: EMBED_LIMIT });
      services.log("daily_done", { tenantId: id, chunks, members });
    } catch (error) {
      services.log("daily_failed", { tenantId: id, error: String(error) });
    }
  }
}
