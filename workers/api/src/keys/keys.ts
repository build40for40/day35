import { findApiKey, forTenant, now, type TenantDb } from "../db/index.ts";

const KEY_PREFIX = "d35_";

export interface ApiKeySummary {
  id: string;
  name: string;
  created_at: string;
  last_used_at: string | null;
}

export function randomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}

export function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export async function hashKey(key: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The secret is only in the return value: the table keeps its SHA-256. */
export async function createKey(db: TenantDb, name: string): Promise<ApiKeySummary & { key: string }> {
  const id = `key_${[...randomBytes(12)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  const key = `${KEY_PREFIX}${base64url(randomBytes(32))}`;
  const created_at = now();
  await db.run("INSERT INTO api_keys (tenant_id, id, name, key_hash, created_at) VALUES (?1, ?2, ?3, ?4, ?5)", id, name, await hashKey(key), created_at);
  return { id, name, key, created_at, last_used_at: null };
}

export function listKeys(db: TenantDb): Promise<ApiKeySummary[]> {
  return db.all<ApiKeySummary>(
    "SELECT id, name, created_at, last_used_at FROM api_keys WHERE tenant_id = ?1 AND revoked_at IS NULL ORDER BY created_at DESC",
  );
}

/** False when the key doesn't exist for this tenant or was already revoked. */
export async function revokeKey(db: TenantDb, id: string): Promise<boolean> {
  const result = await db.run("UPDATE api_keys SET revoked_at = ?3 WHERE tenant_id = ?1 AND id = ?2 AND revoked_at IS NULL", id, now());
  return result.meta.changes > 0;
}

/** The tenant that owns a live key, or null. Records when the key was last used. */
export async function tenantForKey(d1: D1Database, key: string): Promise<string | null> {
  const row = await findApiKey(d1, await hashKey(key));
  if (!row) return null;
  await forTenant(d1, row.tenant_id).run("UPDATE api_keys SET last_used_at = ?3 WHERE tenant_id = ?1 AND id = ?2", row.id, now());
  return row.tenant_id;
}
