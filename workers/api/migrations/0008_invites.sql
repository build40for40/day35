-- One-time invite links a tenant's owner shares to bring members in. Membership itself lives in WorkOS.
-- Like api_keys, only the token's SHA-256 is kept, and a link is looked up by it before the tenant is known.

CREATE TABLE invites (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  label TEXT,
  created_by TEXT NOT NULL,
  inviter_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  used_by TEXT,
  revoked_at TEXT
);
CREATE INDEX invites_tenant ON invites (tenant_id, created_at);
