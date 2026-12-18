-- The content store, per "Tables" in docs/architecture.md (contract 0.3).
-- Every row carries tenant_id, and every query goes through src/db/, which binds it.
-- Booleans are INTEGER 0 or 1, times are ISO 8601 UTC text, JSON columns hold arrays or objects as text.

-- Tenancy

CREATE TABLE tenants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE api_keys (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_used_at TEXT,
  revoked_at TEXT
);
CREATE INDEX api_keys_tenant ON api_keys (tenant_id);

-- Vocabulary

CREATE TABLE topics (
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  label_en TEXT NOT NULL,
  label_fr TEXT NOT NULL,
  belongs TEXT NOT NULL,
  not_belongs TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suggested')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE shows (
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  label TEXT NOT NULL,
  language TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE relationships (
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  label TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);

-- Content

CREATE TABLE works (
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  kind TEXT NOT NULL,
  show TEXT,
  episode_number INTEGER,
  title TEXT NOT NULL,
  language TEXT NOT NULL,
  text_hash TEXT,
  parent_work_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX works_show_episode ON works (tenant_id, show, episode_number);
CREATE INDEX works_parent ON works (tenant_id, parent_work_id) WHERE parent_work_id IS NOT NULL;

CREATE TABLE assets (
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  work_id TEXT,
  title TEXT NOT NULL,
  kind TEXT NOT NULL,
  show TEXT,
  episode_number INTEGER,
  language TEXT NOT NULL,
  platform TEXT NOT NULL,
  url TEXT NOT NULL,
  published_at TEXT NOT NULL,
  parent_id TEXT,
  text TEXT,
  guest TEXT,
  timeliness TEXT NOT NULL,
  tagged_by TEXT NOT NULL CHECK (tagged_by IN ('human', 'agent')),
  tag_confidence REAL NOT NULL,
  needs_review INTEGER NOT NULL DEFAULT 0 CHECK (needs_review IN (0, 1)),
  views INTEGER,
  likes INTEGER,
  comments INTEGER,
  shares INTEGER,
  saves INTEGER,
  link_clicks INTEGER,
  watch_time_sec INTEGER,
  avg_completion REAL,
  new_followers INTEGER,
  email_open_rate REAL,
  email_click_rate REAL,
  metrics_updated_at TEXT,
  rank_percentile REAL,
  top_decile INTEGER CHECK (top_decile IN (0, 1)),
  keywords TEXT NOT NULL DEFAULT '[]',
  topic_suggestions TEXT NOT NULL DEFAULT '[]',
  missing_derivatives TEXT NOT NULL DEFAULT '[]',
  audience_segments TEXT NOT NULL DEFAULT '[]',
  contract_version TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX assets_work ON assets (tenant_id, work_id);
CREATE INDEX assets_show_kind ON assets (tenant_id, show, kind, published_at);
CREATE INDEX assets_published ON assets (tenant_id, published_at);
CREATE INDEX assets_parent ON assets (tenant_id, parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX assets_top_decile ON assets (tenant_id, published_at) WHERE top_decile = 1;
CREATE INDEX assets_needs_review ON assets (tenant_id) WHERE needs_review = 1;

CREATE TABLE work_matches (
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL,
  candidate_asset_id TEXT NOT NULL,
  same_content REAL NOT NULL,
  same_guest REAL NOT NULL,
  clip_of REAL NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('linked', 'review', 'separate')),
  decided_by TEXT NOT NULL CHECK (decided_by IN ('code', 'human')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (tenant_id, asset_id, candidate_asset_id),
  FOREIGN KEY (tenant_id, asset_id) REFERENCES assets (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, candidate_asset_id) REFERENCES assets (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX work_matches_candidate ON work_matches (tenant_id, candidate_asset_id);
CREATE INDEX work_matches_review ON work_matches (tenant_id) WHERE decision = 'review';

CREATE TABLE asset_topics (
  tenant_id TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  topic_id TEXT NOT NULL,
  PRIMARY KEY (tenant_id, asset_id, topic_id),
  FOREIGN KEY (tenant_id, asset_id) REFERENCES assets (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX asset_topics_topic ON asset_topics (tenant_id, topic_id);

CREATE TABLE asset_moments (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  start_ms INTEGER NOT NULL,
  end_ms INTEGER NOT NULL CHECK (end_ms > start_ms),
  summary TEXT NOT NULL,
  clip_worthy INTEGER NOT NULL CHECK (clip_worthy IN (0, 1)),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, asset_id, ordinal),
  FOREIGN KEY (tenant_id, asset_id) REFERENCES assets (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE moment_topics (
  tenant_id TEXT NOT NULL,
  moment_id TEXT NOT NULL,
  topic_id TEXT NOT NULL,
  confidence REAL NOT NULL,
  PRIMARY KEY (tenant_id, moment_id, topic_id),
  FOREIGN KEY (tenant_id, moment_id) REFERENCES asset_moments (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX moment_topics_topic ON moment_topics (tenant_id, topic_id);

CREATE TABLE asset_mentions (
  tenant_id TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('person', 'company')),
  role TEXT NOT NULL CHECK (role IN ('guest', 'mentioned')),
  audience_member_id TEXT,
  PRIMARY KEY (tenant_id, asset_id, type, name, role),
  FOREIGN KEY (tenant_id, asset_id) REFERENCES assets (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX asset_mentions_member ON asset_mentions (tenant_id, audience_member_id) WHERE audience_member_id IS NOT NULL;
CREATE INDEX asset_mentions_name ON asset_mentions (tenant_id, name COLLATE NOCASE);

CREATE TABLE metric_snapshots (
  tenant_id TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  captured_at TEXT NOT NULL,
  views INTEGER,
  likes INTEGER,
  comments INTEGER,
  shares INTEGER,
  saves INTEGER,
  link_clicks INTEGER,
  watch_time_sec INTEGER,
  avg_completion REAL,
  new_followers INTEGER,
  email_open_rate REAL,
  email_click_rate REAL,
  PRIMARY KEY (tenant_id, asset_id, captured_at),
  FOREIGN KEY (tenant_id, asset_id) REFERENCES assets (tenant_id, id) ON DELETE CASCADE
);

-- seq is the integer rowid chunks_fts points at; id is the chunk's id everywhere else.
CREATE TABLE chunks (
  seq INTEGER PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  work_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('header', 'passage')),
  text TEXT NOT NULL,
  char_start INTEGER NOT NULL,
  char_end INTEGER NOT NULL,
  position REAL NOT NULL CHECK (position BETWEEN 0 AND 1),
  timing TEXT NOT NULL CHECK (timing IN ('exact', 'none')),
  start_ms INTEGER,
  end_ms INTEGER,
  speakers TEXT NOT NULL DEFAULT '[]',
  moment_id TEXT,
  summary TEXT,
  summary_source TEXT CHECK (summary_source IN ('moment', 'generated')),
  embedded_at TEXT,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, work_id, ordinal),
  FOREIGN KEY (tenant_id, work_id) REFERENCES works (tenant_id, id) ON DELETE CASCADE,
  CHECK ((timing = 'exact') = (start_ms IS NOT NULL AND end_ms IS NOT NULL))
);
CREATE INDEX chunks_unembedded ON chunks (tenant_id) WHERE embedded_at IS NULL;

CREATE TABLE chunk_topics (
  tenant_id TEXT NOT NULL,
  chunk_id TEXT NOT NULL,
  topic_id TEXT NOT NULL,
  score REAL NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('moment', 'typesafe')),
  PRIMARY KEY (tenant_id, chunk_id, topic_id),
  FOREIGN KEY (tenant_id, chunk_id) REFERENCES chunks (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX chunk_topics_topic ON chunk_topics (tenant_id, topic_id, score);

CREATE VIRTUAL TABLE chunks_fts USING fts5 (
  text,
  summary,
  content = 'chunks',
  content_rowid = 'seq',
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER chunks_fts_insert AFTER INSERT ON chunks BEGIN
  INSERT INTO chunks_fts (rowid, text, summary) VALUES (new.seq, new.text, new.summary);
END;

CREATE TRIGGER chunks_fts_delete AFTER DELETE ON chunks BEGIN
  INSERT INTO chunks_fts (chunks_fts, rowid, text, summary) VALUES ('delete', old.seq, old.text, old.summary);
END;

CREATE TRIGGER chunks_fts_update AFTER UPDATE OF text, summary ON chunks BEGIN
  INSERT INTO chunks_fts (chunks_fts, rowid, text, summary) VALUES ('delete', old.seq, old.text, old.summary);
  INSERT INTO chunks_fts (rowid, text, summary) VALUES (new.seq, new.text, new.summary);
END;

-- Audience

-- seq is the integer rowid audience_fts points at; id is the contract's id everywhere else.
CREATE TABLE audience_members (
  seq INTEGER PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT,
  linkedin_url TEXT,
  segment TEXT NOT NULL,
  status TEXT,
  role TEXT,
  organisation TEXT,
  city TEXT,
  country TEXT,
  preferred_channel TEXT,
  last_contacted_at TEXT,
  can_amplify INTEGER NOT NULL DEFAULT 0 CHECK (can_amplify IN (0, 1)),
  consent TEXT NOT NULL,
  languages TEXT NOT NULL DEFAULT '[]',
  relationship_to_tenant TEXT NOT NULL DEFAULT '[]',
  owned_channels TEXT NOT NULL DEFAULT '[]',
  segment_fields TEXT NOT NULL DEFAULT '{}',
  card_text TEXT,
  card_embedded_at TEXT,
  contract_version TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (tenant_id, id)
);
CREATE INDEX audience_segment ON audience_members (tenant_id, segment);
CREATE INDEX audience_last_contacted ON audience_members (tenant_id, last_contacted_at);
CREATE INDEX audience_linkedin ON audience_members (tenant_id, linkedin_url) WHERE linkedin_url IS NOT NULL;
CREATE INDEX audience_name ON audience_members (tenant_id, name COLLATE NOCASE) WHERE name IS NOT NULL;

CREATE TABLE audience_topics (
  tenant_id TEXT NOT NULL,
  audience_member_id TEXT NOT NULL,
  topic_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('declared', 'inferred')),
  weight REAL NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, audience_member_id, topic_id, source),
  FOREIGN KEY (tenant_id, audience_member_id) REFERENCES audience_members (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX audience_topics_topic ON audience_topics (tenant_id, topic_id);

-- Holds its own copy of the text, because segment_fields is JSON: the triggers flatten its strings into one column.
CREATE VIRTUAL TABLE audience_fts USING fts5 (
  name,
  role,
  organisation,
  segment_text,
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER audience_fts_insert AFTER INSERT ON audience_members BEGIN
  INSERT INTO audience_fts (rowid, name, role, organisation, segment_text)
  VALUES (
    new.seq, new.name, new.role, new.organisation,
    (SELECT group_concat(value, ' ') FROM json_tree(new.segment_fields) WHERE type = 'text')
  );
END;

CREATE TRIGGER audience_fts_delete AFTER DELETE ON audience_members BEGIN
  DELETE FROM audience_fts WHERE rowid = old.seq;
END;

CREATE TRIGGER audience_fts_update AFTER UPDATE OF name, role, organisation, segment_fields ON audience_members BEGIN
  DELETE FROM audience_fts WHERE rowid = old.seq;
  INSERT INTO audience_fts (rowid, name, role, organisation, segment_text)
  VALUES (
    new.seq, new.name, new.role, new.organisation,
    (SELECT group_concat(value, ' ') FROM json_tree(new.segment_fields) WHERE type = 'text')
  );
END;
