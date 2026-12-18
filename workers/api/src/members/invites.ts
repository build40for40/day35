import type { AuthUser, Workos } from "../auth/workos.ts";
import { findOpenInvite, forTenant, getTenant, now, type TenantDb, type TenantRow } from "../db/index.ts";
import { base64url, hashKey, randomBytes } from "../keys/keys.ts";

const INVITE_DAYS = 7;
export const INVITE_TOKEN = /^[A-Za-z0-9_-]{43}$/;

export interface InviteSummary {
  id: string;
  label: string | null;
  created_at: string;
  expires_at: string;
}

export interface InvitePreview {
  tenant: { name: string };
  invited_by: string;
  expires_at: string;
}

export const displayName = (user: AuthUser) => user.firstName?.trim() || user.email.split("@")[0]!;

/** The token is only in the return value: the table keeps its SHA-256, like an API key. */
export async function createInvite(db: TenantDb, inviter: AuthUser, label: string | null): Promise<InviteSummary & { token: string }> {
  const id = `inv_${[...randomBytes(12)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  const token = base64url(randomBytes(32));
  const created_at = now();
  const expires_at = new Date(Date.parse(created_at) + INVITE_DAYS * 24 * 60 * 60 * 1000).toISOString();
  await db.run(
    "INSERT INTO invites (tenant_id, id, token_hash, label, created_by, inviter_name, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
    id,
    await hashKey(token),
    label,
    inviter.id,
    displayName(inviter),
    created_at,
    expires_at,
  );
  return { id, label, created_at, expires_at, token };
}

export function listOpenInvites(db: TenantDb): Promise<InviteSummary[]> {
  return db.all<InviteSummary>(
    `SELECT id, label, created_at, expires_at FROM invites
     WHERE tenant_id = ?1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?2 ORDER BY created_at DESC`,
    now(),
  );
}

/** False when the invite isn't this tenant's or is no longer open. */
export async function revokeInvite(db: TenantDb, id: string): Promise<boolean> {
  const result = await db.run(
    "UPDATE invites SET revoked_at = ?3 WHERE tenant_id = ?1 AND id = ?2 AND used_at IS NULL AND revoked_at IS NULL",
    id,
    now(),
  );
  return result.meta.changes > 0;
}

export async function previewInvite(d1: D1Database, token: string): Promise<InvitePreview | null> {
  if (!INVITE_TOKEN.test(token)) return null;
  const invite = await findOpenInvite(d1, await hashKey(token), now());
  return invite && { tenant: { name: invite.tenant_name }, invited_by: invite.inviter_name, expires_at: invite.expires_at };
}

/**
 * Makes the user a member of the invite's tenant and uses the invite up. Someone who is already a member
 * lands in the tenant and leaves the invite open. Null when the invite is unknown, used, revoked or expired.
 */
export async function acceptInvite(d1: D1Database, workos: Workos, token: string, user: AuthUser): Promise<TenantRow | null> {
  if (!INVITE_TOKEN.test(token)) return null;
  const at = now();
  const invite = await findOpenInvite(d1, await hashKey(token), at);
  if (!invite) return null;

  if ((await workos.organizationIdsFor(user.id)).includes(invite.tenant_id)) return getTenant(d1, invite.tenant_id);

  const db = forTenant(d1, invite.tenant_id);
  const claimed = await db.run(
    "UPDATE invites SET used_at = ?3, used_by = ?4 WHERE tenant_id = ?1 AND id = ?2 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?3",
    invite.id,
    at,
    user.id,
  );
  if (claimed.meta.changes === 0) return null;

  try {
    await workos.addMember(invite.tenant_id, user.id);
  } catch (error) {
    await db.run("UPDATE invites SET used_at = NULL, used_by = NULL WHERE tenant_id = ?1 AND id = ?2", invite.id);
    throw error;
  }
  return getTenant(d1, invite.tenant_id);
}
