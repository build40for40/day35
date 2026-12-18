import { z } from "zod";
import { forTenant } from "../db/index.ts";
import { StoreError } from "../store/schema.ts";
import { collectTenant, BATCH_SIZE } from "./collect.ts";
import { encryptSecret, isValidEncryptionKey } from "./secrets.ts";
import { parseUnipileDsn, UNIPILE_ACCOUNT_ID } from "./sources/unipile.ts";
import { getAssetAnalytics, listAnalytics, listSources } from "./read.ts";
import { defaultRegistry, type SourceRegistry } from "./registry.ts";

export type AnalyticsEnv = Pick<Env, "DB"> & { ANALYTICS_KEY_ENCRYPTION_KEY?: string };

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

const connectBody = z.strictObject({
  dsn: z
    .string()
    .trim()
    .max(200)
    .refine((v) => parseUnipileDsn(v) !== null, "The address must be a Unipile one, like api1.unipile.com:13111"),
  api_key: z.string().trim().min(8).max(512).regex(/^\S+$/, "The API key can't contain spaces"),
  account_id: z.string().trim().regex(UNIPILE_ACCOUNT_ID, "Use the account id Unipile shows for the connected LinkedIn account (letters, numbers, - and _)"),
});

const CHECK_TIMEOUT_MS = 8000;

/** One cheap call to prove the three values work together before anything is saved. Never echoes the key or Unipile's body. */
async function checkUnipile(host: string, apiKey: string, accountId: string, fetchFn: typeof fetch): Promise<void> {
  let response: Response;
  try {
    response = await fetchFn(`https://${host}/api/v1/accounts/${encodeURIComponent(accountId)}`, {
      headers: { "X-API-KEY": apiKey, Accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
  } catch {
    throw new StoreError(502, "We couldn't reach Unipile at that address. Check the address and try again.");
  }
  await response.body?.cancel().catch(() => undefined);
  if (response.status === 401 || response.status === 403) throw new StoreError(400, "Unipile didn't accept that API key for that address. Nothing was saved.");
  if (response.status === 404) throw new StoreError(400, "Unipile doesn't know that account id. Nothing was saved.");
  if (!response.ok) throw new StoreError(502, `Unipile answered with an error (HTTP ${response.status}). Nothing was saved, try again in a bit.`);
}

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
 * `GET /analytics/assets`, `GET /analytics/assets/:id`, `GET /analytics/sources`, `POST /analytics/run` and
 * `GET|PUT|DELETE /analytics/connections/unipile`.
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
    if (resource === "connections" && rawId === "unipile") {
      // The key is never read back out: the state says only that a connection exists, where it points and which account.
      const state = async () => {
        const row = await db.first<{ dsn_host: string; account_id: string; updated_at: string }>("SELECT dsn_host, account_id, updated_at FROM unipile_connections WHERE tenant_id = ?1");
        return {
          connected: row !== null,
          dsn_host: row?.dsn_host ?? null,
          account_id: row?.account_id ?? null,
          updated_at: row?.updated_at ?? null,
          saving_enabled: isValidEncryptionKey(env.ANALYTICS_KEY_ENCRYPTION_KEY),
        };
      };
      if (method === "GET") return json(await state());
      if (method === "PUT") {
        const input = connectBody.parse(await body(request));
        const encryptionKey = env.ANALYTICS_KEY_ENCRYPTION_KEY;
        if (!isValidEncryptionKey(encryptionKey)) return json({ error: "Connecting Unipile isn't switched on yet" }, 503);
        const host = parseUnipileDsn(input.dsn)!;
        await checkUnipile(host, input.api_key, input.account_id, deps.fetch ?? fetch);
        const at = (deps.now ?? (() => new Date()))().toISOString();
        await db.batch([
          db.prepare(
            `INSERT INTO unipile_connections (tenant_id, dsn_host, account_id, api_key_enc, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5)
             ON CONFLICT (tenant_id) DO UPDATE SET dsn_host = excluded.dsn_host, account_id = excluded.account_id, api_key_enc = excluded.api_key_enc, updated_at = excluded.updated_at`,
            host,
            input.account_id,
            await encryptSecret(input.api_key, encryptionKey, tenantId),
            at,
          ),
          // Assets that were waiting on a connection are due again, so numbers arrive at the next run, not in a week.
          db.prepare("DELETE FROM metric_status WHERE tenant_id = ?1 AND reason = 'not_connected'"),
        ]);
        return json(await state());
      }
      if (method === "DELETE") {
        await db.run("DELETE FROM unipile_connections WHERE tenant_id = ?1");
        return json(await state());
      }
      return null;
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
        encryptionKey: env.ANALYTICS_KEY_ENCRYPTION_KEY,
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
