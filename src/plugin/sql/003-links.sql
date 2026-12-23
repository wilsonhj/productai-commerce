-- The revision is also the opaque, write-once Vault path. Credentials stay out of SQL.
CREATE TABLE plugin_provider_links (
  tenant text NOT NULL, subject text NOT NULL, client_id text NOT NULL, grant_version bigint NOT NULL,
  provider text NOT NULL CHECK (provider IN ('axioms', 'perplexity')),
  revision uuid UNIQUE NOT NULL, policy text NOT NULL,
  status text NOT NULL CHECK (status IN ('authorizing', 'pending', 'ready', 'failed')),
  expires_at bigint, state_hash text, verifier text,
  scopes text[] NOT NULL DEFAULT '{}', renewable boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant, subject, client_id, grant_version, provider)
);

-- An intent is durable before the Vault write. Successful publication removes it
-- atomically. A crash or ambiguous response therefore cannot strand a credential.
CREATE TABLE plugin_secret_cleanup (
  path uuid PRIMARY KEY, due timestamptz NOT NULL DEFAULT clock_timestamp(),
  intent uuid NOT NULL DEFAULT gen_random_uuid()
);

CREATE FUNCTION plugin_retire_secret() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'ready' THEN
    INSERT INTO plugin_secret_cleanup (path) VALUES (OLD.revision) ON CONFLICT DO NOTHING;
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER plugin_retire_secret AFTER DELETE ON plugin_provider_links
  FOR EACH ROW EXECUTE FUNCTION plugin_retire_secret();

-- Includes an interrupted disconnect or generation change initiated by P03.
CREATE FUNCTION plugin_retire_links() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM plugin_provider_links WHERE tenant=NEW.tenant AND subject=NEW.subject
    AND client_id=NEW.client_id AND grant_version=NEW.grant_version;
  RETURN NEW;
END $$;
CREATE TRIGGER plugin_retire_links AFTER INSERT ON plugin_revocations
  FOR EACH ROW EXECUTE FUNCTION plugin_retire_links();
