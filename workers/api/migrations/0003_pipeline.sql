-- What the ingest pipeline needs beyond 0002.

-- The asset whose title, guest and text a work is chunked from. When that asset is deleted the work is rebuilt
-- from the assets it has left, or dropped if it has none.
ALTER TABLE works ADD COLUMN source_asset_id TEXT;
CREATE INDEX works_source_asset ON works (tenant_id, source_asset_id);

-- When the chunk's topics were last set, from its moment or from TypeSafe. Null means not tagged yet,
-- which an empty chunk_topics can't tell apart from "tagged, and no topic scored high enough".
ALTER TABLE chunks ADD COLUMN tagged_at TEXT;

CREATE INDEX audience_unembedded ON audience_members (tenant_id) WHERE card_embedded_at IS NULL;
