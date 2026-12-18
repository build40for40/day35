-- Vector ids are unique across the whole index, not per namespace, so a member's vector id hashes the tenant in.
-- Search maps a vector back to its member through this column.
ALTER TABLE audience_members ADD COLUMN vector_id TEXT;
CREATE INDEX audience_vector ON audience_members (tenant_id, vector_id) WHERE vector_id IS NOT NULL;

-- Re-embed every member under its new id.
UPDATE audience_members SET card_embedded_at = NULL;
