-- What the store routes and agent tools write, per "Tables" in docs/architecture.md:
-- tag_changes when someone fixes an asset's tags, and events for each contact logged with an audience member.

CREATE TABLE tag_changes (
  tenant_id TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  moment_id TEXT,
  at TEXT NOT NULL,
  by TEXT NOT NULL,
  removed TEXT NOT NULL DEFAULT '[]',
  added TEXT NOT NULL DEFAULT '[]',
  FOREIGN KEY (tenant_id, asset_id) REFERENCES assets (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX tag_changes_asset ON tag_changes (tenant_id, asset_id, at);

CREATE TABLE events (
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  type TEXT NOT NULL,
  asset_id TEXT,
  audience_member_id TEXT,
  actor TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  occurred_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX events_member ON events (tenant_id, audience_member_id, occurred_at) WHERE audience_member_id IS NOT NULL;
CREATE INDEX events_asset ON events (tenant_id, asset_id, occurred_at) WHERE asset_id IS NOT NULL;
