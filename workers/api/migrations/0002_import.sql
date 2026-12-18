-- What POST /import needs beyond 0001: the contract 0.4 columns it writes, per "Tables" in docs/architecture.md,
-- and hashes that let it tell an unchanged record from a changed one without rebuilding it from its child tables.

ALTER TABLE tenants ADD COLUMN topic_list_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE topics ADD COLUMN parent_id TEXT;
ALTER TABLE asset_topics ADD COLUMN confidence REAL NOT NULL DEFAULT 1;
ALTER TABLE assets ADD COLUMN topic_list_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE assets ADD COLUMN sub_kind TEXT;
ALTER TABLE assets ADD COLUMN sub_platform TEXT;
ALTER TABLE audience_members ADD COLUMN sub_segment TEXT;

CREATE TABLE sub_values (
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  list TEXT NOT NULL CHECK (list IN ('kind', 'platform', 'segment')),
  id TEXT NOT NULL,
  parent TEXT NOT NULL,
  label TEXT NOT NULL,
  PRIMARY KEY (tenant_id, list, id)
);

-- record_hash covers the whole contract record. content_hash leaves out metrics, snapshots and rank fields,
-- so a metrics-only sync updates the row without sending the asset back through the pipeline.
ALTER TABLE assets ADD COLUMN record_hash TEXT;
ALTER TABLE assets ADD COLUMN content_hash TEXT;
ALTER TABLE audience_members ADD COLUMN record_hash TEXT;
