import { z } from "zod";
import { forTenant } from "../db/index.ts";
import { StoreError } from "../store/schema.ts";
import { collectTenant, BATCH_SIZE } from "./collect.ts";
import { getAssetAnalytics, listAnalytics, listSources } from "./read.ts";
import { defaultRegistry, type SourceRegistry } from "./registry.ts";

export type AnalyticsEnv = Pick<Env, "DB">;

export interface AnalyticsDeps {
  registry?: SourceRegistry;
  fetch?: typeof fetch;
  now?: () => Date;
}

/** A person can ask for one asset to be looked at again, but not more often than this. */
export const MANUAL_RECHECK_MINUTES = 10;

const runBody = z.strictObject({
  limit: z.number().int().min(1).max(100).optional().describe(`How many due assets to look at. Default ${BATCH_SIZE}`),
  asset_id: z.string().trim().min(1).max(200).optional().describe("Look at just this asset again"),
});

const json = (body: unknown, status = 200) => Response.json(body, { status });

async function body(request: Request): Promise<unknown> {
  const text = await request.text();
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new StoreError(400, "The body must be JSON");
  }
}

/**
 * The analytics routes for a tenant the caller has already resolved:
 * `GET /analytics/assets`, `GET /analytics/assets/:id`, `GET /analytics/sources` and `POST /analytics/run`.
 * Returns null for any other route.
 */
export async function handleAnalytics(request: Request, route: string, env: AnalyticsEnv, tenantId: string, deps: AnalyticsDeps = {}): Promise<Response | null> {
  const parts = route.split("/").filter(Boolean);
  if (parts[0] !== "analytics") return null;
  const [, resource, rawId, ...rest] = parts;
  if (rest.length > 0) return null;
  const db = forTenant(env.DB, tenantId);
  const { method } = request;

  try {
    if (resource === "assets" && method === "GET") {
      if (!rawId) return json(await listAnalytics(db, Object.fromEntries(new URL(request.url).searchParams), deps.now?.()));
      let id: string;
      try {
        id = decodeURIComponent(rawId);
      } catch {
        return null;
      }
      const detail = await getAssetAnalytics(db, id);
      return detail ? json(detail) : json({ error: "Not found" }, 404);
    }
    if (resource === "sources" && !rawId && method === "GET") return json(listSources(deps.registry ?? defaultRegistry));
    if (resource === "run" && !rawId && method === "POST") {
      const input = runBody.parse(await body(request));
      if (input.asset_id) {
        const now = (deps.now ?? (() => new Date()))();
        const known = await db.first<{ attempted_at: string | null }>(
          `SELECT s.attempted_at FROM assets a LEFT JOIN metric_status s ON s.tenant_id = a.tenant_id AND s.asset_id = a.id WHERE a.tenant_id = ?1 AND a.id = ?2`,
          input.asset_id,
        );
        if (!known) return json({ error: "Not found" }, 404);
        if (known.attempted_at && now.getTime() - Date.parse(known.attempted_at) < MANUAL_RECHECK_MINUTES * 60_000) {
          return json({ error: `That one was checked less than ${MANUAL_RECHECK_MINUTES} minutes ago. Give it a bit.` }, 429);
        }
      }
      const summary = await collectTenant(db, {
        trigger: "manual",
        registry: deps.registry,
        fetch: deps.fetch,
        now: deps.now,
        limit: input.limit,
        assetId: input.asset_id,
      });
      return json(summary);
    }
    return null;
  } catch (error) {
    if (error instanceof z.ZodError) return json({ error: "Invalid request", issues: z.flattenError(error) }, 400);
    if (error instanceof StoreError) return json({ error: error.message }, error.status);
    throw error;
  }
}
