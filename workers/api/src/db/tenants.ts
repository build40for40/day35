import type { ApiKeyRow, InviteRow, TenantRow } from "./rows.ts";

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

/** Like `findApiKey`, an invite link starts without a tenant. Only a link that is still open is found. */
export function findOpenInvite(d1: D1Database, tokenHash: string, at: string): Promise<(InviteRow & { tenant_name: string }) | null> {
  return d1
    .prepare(
      `SELECT invites.*, tenants.name AS tenant_name FROM invites JOIN tenants ON tenants.id = invites.tenant_id
       WHERE token_hash = ?1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?2`,
    )
    .bind(tokenHash, at)
    .first();
}

/** The tenants among some organization ids, in the order given. */
export async function getTenants(d1: D1Database, ids: string[]): Promise<TenantRow[]> {
  if (ids.length === 0) return [];
  const { results } = await d1
    .prepare(`SELECT * FROM tenants WHERE id IN (${ids.map((_, i) => `?${i + 1}`).join(", ")})`)
    .bind(...ids)
    .all<TenantRow>();
  return ids.flatMap((id) => results.filter((t) => t.id === id));
}

export async function lastSpace(d1: D1Database, userId: string): Promise<string | null> {
  const row = await d1.prepare("SELECT tenant_id FROM last_spaces WHERE user_id = ?1").bind(userId).first<{ tenant_id: string }>();
  return row?.tenant_id ?? null;
}

export async function rememberSpace(d1: D1Database, userId: string, tenantId: string): Promise<void> {
  await d1
    .prepare("INSERT INTO last_spaces (user_id, tenant_id, used_at) VALUES (?1, ?2, ?3) ON CONFLICT (user_id) DO UPDATE SET tenant_id = ?2, used_at = ?3")
    .bind(userId, tenantId, new Date().toISOString())
    .run();
}
