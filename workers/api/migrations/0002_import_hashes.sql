-- Lets POST /import tell an unchanged record from a changed one without rebuilding it from its child tables.
-- record_hash covers the whole contract record. content_hash leaves out metrics, snapshots and rank fields,
-- so a metrics-only sync updates the row without sending the asset back through the pipeline.

ALTER TABLE assets ADD COLUMN record_hash TEXT;
ALTER TABLE assets ADD COLUMN content_hash TEXT;
ALTER TABLE audience_members ADD COLUMN record_hash TEXT;
