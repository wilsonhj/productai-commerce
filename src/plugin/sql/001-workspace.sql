-- Shared with the identity adapter. A disconnected grant cannot open a new workspace.
CREATE TABLE IF NOT EXISTS plugin_revocations (
  tenant text NOT NULL,
  subject text NOT NULL,
  client_id text NOT NULL,
  grant_version bigint NOT NULL,
  PRIMARY KEY (tenant, subject, client_id, grant_version)
);

-- The preview becomes the run in place. Deadlines are UTC epoch milliseconds.
CREATE TABLE plugin_previews (
  preview_id text PRIMARY KEY,
  tenant text NOT NULL,
  subject text NOT NULL,
  client_id text NOT NULL,
  grant_version bigint NOT NULL,
  plan jsonb NOT NULL,
  expires_at bigint NOT NULL,
  cancelled boolean NOT NULL DEFAULT false,
  run_id text UNIQUE,
  run_deadline bigint,
  result jsonb,
  CHECK ((run_id IS NULL) = (run_deadline IS NULL)),
  CHECK (NOT cancelled OR run_id IS NULL),
  CHECK (result IS NULL OR run_id IS NOT NULL)
);
CREATE INDEX plugin_workspace_runs ON plugin_previews (tenant, subject, client_id, grant_version, expires_at);
CREATE INDEX plugin_unfinished_runs ON plugin_previews (run_deadline) WHERE result IS NULL AND run_id IS NOT NULL;
CREATE INDEX plugin_preview_expiry ON plugin_previews (expires_at);

CREATE TABLE plugin_reservations (
  run_id text REFERENCES plugin_previews (run_id) ON DELETE CASCADE,
  operation_key text,
  PRIMARY KEY (run_id, operation_key)
);

CREATE TABLE plugin_comparisons (
  comparison_id text PRIMARY KEY,
  tenant text NOT NULL,
  subject text NOT NULL,
  client_id text NOT NULL,
  grant_version bigint NOT NULL,
  actor jsonb NOT NULL,
  input jsonb NOT NULL,
  expires_at bigint NOT NULL
);
CREATE INDEX plugin_workspace_comparisons ON plugin_comparisons (tenant, subject, client_id, grant_version, expires_at);
CREATE INDEX plugin_comparison_expiry ON plugin_comparisons (expires_at);
