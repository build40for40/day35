-- A tenant's own Unipile connection for LinkedIn analytics (docs/analytics.md). One row per tenant.
-- api_key_enc is the tenant's Unipile API key, AES-GCM encrypted with a Worker secret and bound to the tenant id.
-- It is never returned by the API and never logged. The DSN host and the account id are not secrets.
CREATE TABLE unipile_connections (
  tenant_id TEXT NOT NULL PRIMARY KEY REFERENCES tenants (id) ON DELETE CASCADE,
  dsn_host TEXT NOT NULL,
  account_id TEXT NOT NULL,
  api_key_enc TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
