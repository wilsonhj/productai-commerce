-- One rolling UTC daily counter per account and provider, independent of
-- client, grant and workspace. No provider key or request payload is retained.
CREATE TABLE plugin_allowance (
  account_hash bytea NOT NULL,
  provider text NOT NULL,
  usage_day bigint NOT NULL,
  used integer NOT NULL CHECK (used >= 0),
  held_until bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (account_hash, provider)
);
