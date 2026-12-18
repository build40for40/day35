-- The space each person used last, so signing in takes someone in several spaces back where they were.
-- Keyed by WorkOS user id, and looked up before a tenant is known, like api_keys.

CREATE TABLE last_spaces (
  user_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  used_at TEXT NOT NULL
);
