-- Analytics (docs/analytics.md). Additive only: two columns, two tables, no change to what the import or the pipeline write.

-- Which source(s) a snapshot came from, comma separated ('public-page', or 'youtube-api,public-page'). NULL for imported history.
ALTER TABLE metric_snapshots ADD COLUMN source TEXT;

-- The source(s) behind the latest values on the asset row, from the most recent collection run that changed them.
ALTER TABLE assets ADD COLUMN metrics_source TEXT;

-- The last attempt to collect an asset's numbers: one row per asset, overwritten each run. This is how the screen can
-- say "we couldn't read this one, and why" and how the collector knows what is due. It is not the time series.
CREATE TABLE metric_status (
  tenant_id TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('updated', 'unchanged', 'not_available', 'error')),
  -- A NotAvailableReason from src/analytics/types.ts when outcome is 'not_available' or 'error'.
  reason TEXT,
  detail TEXT,
  attempted_at TEXT NOT NULL,
  last_success_at TEXT,
  PRIMARY KEY (tenant_id, asset_id),
  FOREIGN KEY (tenant_id, asset_id) REFERENCES assets (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX metric_status_due ON metric_status (tenant_id, attempted_at);

-- A log of collection runs: who started it, the counts, and a capped list of what happened to which asset.
CREATE TABLE metric_runs (
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  trigger TEXT NOT NULL CHECK (trigger IN ('cron', 'manual')),
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  attempted INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  unchanged INTEGER NOT NULL,
  not_available INTEGER NOT NULL,
  errors INTEGER NOT NULL,
  remaining INTEGER NOT NULL,
  results TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX metric_runs_started ON metric_runs (tenant_id, started_at);
