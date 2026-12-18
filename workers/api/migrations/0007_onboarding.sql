-- The setup page's questions, answered in the creator's own words, for an agent to turn into their lists and imports.
-- Same conventions as 0001: tenant_id on every row, ISO 8601 UTC times.

CREATE TABLE onboarding_answers (
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  question_id TEXT NOT NULL,
  answer TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, question_id)
);
