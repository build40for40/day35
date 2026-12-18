-- The plays layer, per "Tables" in docs/plays.md: each morning's plays, the sends on them, and the dates worth sweating content for.
-- Asset and audience ids are the contract's ids without foreign keys, so plays survive a re-import.
-- Same conventions as 0001: tenant_id on every row, booleans as 0 or 1, ISO 8601 UTC times, JSON as text.

CREATE TABLE plays (
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  run_date TEXT NOT NULL,
  rank INTEGER NOT NULL,
  rung TEXT NOT NULL CHECK (rung IN ('timely', 'fresh', 'evergreen', 'caught_up')),
  headline TEXT NOT NULL,
  why_now TEXT NOT NULL,
  trigger_kind TEXT NOT NULL,
  trigger_label TEXT NOT NULL,
  trigger_url TEXT,
  trigger_date TEXT,
  asset_id TEXT,
  -- A copy of what the page shows, so a play still reads well if the asset changes.
  asset TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'skipped')),
  skip_reason TEXT,
  skip_note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX plays_run_date ON plays (tenant_id, run_date, rank);
CREATE INDEX plays_asset ON plays (tenant_id, asset_id) WHERE asset_id IS NOT NULL;

CREATE TABLE play_actions (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  play_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  reach TEXT NOT NULL,
  channel TEXT NOT NULL,
  audience_label TEXT NOT NULL,
  audience_member_id TEXT,
  segment TEXT,
  audience_size INTEGER,
  why TEXT,
  draft TEXT NOT NULL,
  -- The id of the action this one follows on the same play, like a collab post after the reconnect.
  follows TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'skipped')),
  outcome TEXT CHECK (outcome IN ('replied', 'no_reply')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, play_id) REFERENCES plays (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX play_actions_play ON play_actions (tenant_id, play_id, ordinal);
CREATE INDEX play_actions_member ON play_actions (tenant_id, audience_member_id) WHERE audience_member_id IS NOT NULL;

-- Recurring dates (Demo Day, Slush, the fund's birthday). Not the contract's moments, which are stretches of an episode.
CREATE TABLE occasions (
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  next_date TEXT NOT NULL,
  lead_days INTEGER NOT NULL DEFAULT 14,
  topics TEXT NOT NULL DEFAULT '[]',
  asset_ids TEXT NOT NULL DEFAULT '[]',
  audience_member_ids TEXT NOT NULL DEFAULT '[]',
  notes TEXT,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX occasions_next_date ON occasions (tenant_id, next_date);
