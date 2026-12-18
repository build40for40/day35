-- The plays layer learns from the host (docs/plays.md, "Feedback"). Additive only.

-- A remix: what the host is about to post (a carousel, a short), and the posts it's made from.
ALTER TABLE plays ADD COLUMN cover TEXT;
ALTER TABLE plays ADD COLUMN made_from TEXT NOT NULL DEFAULT '[]';

-- Who to tag in a public post, and the link to it once it's live, so follow-ups can carry it.
ALTER TABLE play_actions ADD COLUMN mentions TEXT NOT NULL DEFAULT '[]';
ALTER TABLE play_actions ADD COLUMN link TEXT;

-- What the host told the brain ("never ask founders before it's posted"). The morning run reads these first.
CREATE TABLE play_notes (
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  body TEXT NOT NULL,
  -- The play it was about, if any. No foreign key, so a note outlives its play.
  play_id TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX play_notes_created ON play_notes (tenant_id, created_at);
