-- Shared with the ledger. Both writers take the same per-generation transaction lock.
CREATE TABLE IF NOT EXISTS plugin_revocations (
  tenant text NOT NULL, subject text NOT NULL, client_id text NOT NULL, grant_version bigint NOT NULL,
  PRIMARY KEY (tenant, subject, client_id, grant_version)
);

-- Keep the high-water mark when the short-lived encrypted proof expires.
CREATE TABLE plugin_grants (
  tenant text NOT NULL, subject text NOT NULL, client_id text NOT NULL,
  grant_version bigint NOT NULL, host text NOT NULL, scopes text[] NOT NULL,
  issued_at timestamptz NOT NULL, expires_at timestamptz NOT NULL, iv bytea, proof bytea,
  PRIMARY KEY (tenant, subject, client_id)
);
CREATE INDEX plugin_grants_expiration ON plugin_grants (expires_at) WHERE proof IS NOT NULL;

CREATE TABLE plugin_logins (
  cookie_hash bytea PRIMARY KEY, state text NOT NULL, verifier text NOT NULL, nonce text NOT NULL,
  preview_id text NOT NULL, expires_at timestamptz NOT NULL
);
CREATE INDEX plugin_logins_expiration ON plugin_logins (expires_at);

CREATE TABLE plugin_sessions (
  cookie_hash bytea PRIMARY KEY, csrf text NOT NULL, expires_at timestamptz NOT NULL,
  tenant text NOT NULL, subject text NOT NULL, client_id text NOT NULL,
  grant_version bigint NOT NULL, host text NOT NULL, scopes text[] NOT NULL
);
CREATE INDEX plugin_sessions_expiration ON plugin_sessions (expires_at);
CREATE INDEX plugin_sessions_grant ON plugin_sessions (tenant, subject, client_id, grant_version);
