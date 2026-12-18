import type { ApiKeyRow, TenantRow } from "./rows.ts";

/** Creates the tenant on first sign-up and leaves an existing one alone. */
export async function ensureTenant(d1: D1Database, tenantId: string, name: string): Promise<TenantRow> {
  await d1.prepare("INSERT INTO tenants (id, name) VALUES (?1, ?2) ON CONFLICT (id) DO NOTHING").bind(tenantId, name).run();
  return (await getTenant(d1, tenantId))!;
}

export function getTenant(d1: D1Database, tenantId: string): Promise<TenantRow | null> {
  return d1.prepare("SELECT * FROM tenants WHERE id = ?1").bind(tenantId).first<TenantRow>();
}

/** The one lookup that starts without a tenant: an API key's hash resolves to the tenant that owns it. */
export function findApiKey(d1: D1Database, keyHash: string): Promise<ApiKeyRow | null> {
  return d1.prepare("SELECT * FROM api_keys WHERE key_hash = ?1 AND revoked_at IS NULL").bind(keyHash).first<ApiKeyRow>();
}
