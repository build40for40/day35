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
