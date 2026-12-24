# Run a private Commerce pilot behind Caddy

Use one Compose project on each of two independent Linux hosts. Use the same
approved application digest on both. Each operator owns their DNS, issuer,
database, secrets, backup and rollback. This example starts no database or
issuer. It leaves the existing web deployment alone.

## Verify the candidate offline

Work from the checkout root. Follow the [database and browser setup](../../docs/plugin/validation.md#offline-verification)
for disposable loopback PostgreSQL 16, OpenSSL, Playwright and Chromium.
Use Node 24, Docker with Compose v2 or later and
[Caddy 2.11.9](https://github.com/caddyserver/caddy/releases/tag/v2.11.9)
on `PATH`. Check its release checksum. The [workflow](../../.github/workflows/plugin-postgres.yml)
pins the Linux archive and validates an example Compose project. Install dependencies
before restricting the test runner to loopback.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run check
node scripts/plugin-openapi.ts --check
npm test
node --test scripts/validation/plugin-postgres.mjs scripts/validation/plugin-browser.mjs
node --test scripts/validation/plugin-edge.mjs
```

Require zero failures and zero skips, including the existing browser and database
checks. The edge test runs Caddy with the [production rules](Caddyfile),
temporary loopback listeners, a private CA and a local Commerce fixture. It
checks discovery, cancellation, untrusted traffic, lost responses, timeouts and
log privacy. It never installs a trust root or contacts a real issuer.

Confirm the reviewed revision includes [public Axioms OAuth](https://github.com/wilsonhj/productai-commerce/pull/53).
Build once for the CPU architecture shared by both hosts.

```sh
docker build -f Dockerfile.plugin -t commerce-plugin:pilot .
```

Publish only with authorization to the approved private registry. Record the
Git revision, package version, platform and registry digest together. Supply
`COMMERCE_IMAGE` as the full repository reference ending in `@sha256:` and
64 lowercase hex digits. Compare the complete value with the approved record
before each migration and startup. Compose requires a value but also accepts tags.

## Prepare each host

1. Approve one exact public HTTPS origin with no path, trailing slash or explicit
   port. Point that name directly at the host. Allow inbound TCP 443 for clients
   and [ACME TLS-ALPN validation](https://caddyserver.com/docs/automatic-https#tls-alpn-challenge).
   Caddy stores certificates and private keys in the project’s `certificates`
   volume. Protect and retain it across replacements. The admin API, HTTP
   challenge and redirects are off.
2. Reserve `172.28.244.0/29` for the private bridge. Resolve subnet conflicts
   before starting. Only Caddy and the plugin share it. The fixed Caddy address
   is also the plugin's trusted peer. Keep Docker administration private.
   Restrict outbound traffic at the host to approved dependencies, including
   DNS, certificate issuance, PostgreSQL, Vault, the issuer and later approved
   sources. Apply connection and rate limits there. Keep timeouts above three
   minutes. Disable request capture in infrastructure logs, traces and database
   diagnostics. Monitor availability, certificate expiry and aggregate service
   metrics. Caddy logs startup and certificate events. It omits request and
   proxy errors because they can include private queries.
3. Provision a fresh private PostgreSQL 16 database and Vault KV v2 mount.
   Require verified TLS outside loopback, including `?sslmode=verify-full` for
   PostgreSQL. For a private CA, set `COMMERCE_CA_FILE` to the absolute path of
   its certificate, readable by every user, and add
   `-f deploy/pilot/private-ca.yaml` after the first `-f` option in every
   Compose command below. Use a migration role that owns the schema and a narrower
   application role with schema usage and the required table and sequence
   permissions. Use the [documented Vault policy](../../docs/configuration.md#required-startup-settings).
   Rehearse a consistent encrypted backup and restore of both stores and
   required keys in isolation. Record the procedure, verification and owner
   privately. A database binds to profile, origin, issuer, Vault origin and
   mount. Allocate a fresh database for a replacement origin.
4. Register the confidential browser callback at the approved origin plus
   `/auth/callback`. Seed at least one real [assistant client](../../docs/plugin/hosts.md)
   and an invited adult member before startup. Empty client lists fail.
   Set the correct profile (`managed` or `self-hosted`) and use a separate
   issuer for each installation.

## Migrate and start

Inject settings through the operator's protected environment in a clean shell.
Set a distinct `COMPOSE_PROJECT_NAME` per operator and use
`COMPOSE_DISABLE_ENV_FILE=1` to avoid local dotenv files. Keep environment
values out of command lines, shell tracing, source control and images. Use only
`config --quiet` with real settings. Compose output and Docker inspection can
expose secrets.

First inject the approved image and the migration role's
`COMMERCE_DATABASE_URL`. The one-off job receives only this database setting
and runs `node src/plugin/migrate.ts`. Stop on any error.

```sh
docker compose -f deploy/pilot/compose.yaml run --rm migrate
```

Switch to the application role's database URL. Supply all
[required plugin settings](../../docs/configuration.md#required-startup-settings)
except `COMMERCE_TRUSTED_PROXY`, which Compose sets. Caddy receives only
`COMMERCE_ORIGIN`. Start with this value for `COMMERCE_DAILY_LIMITS`.

```json
{"perplexity":0,"seller":0,"axioms":0,"simplycodes":0,"ecb":0}
```

Leave `COMMERCE_PERPLEXITY_ALLOWED`, `COMMERCE_AXIOMS_*` and
`COMMERCE_OPERATOR*` absent. After separate approval, the template can
pass through individual search permission and the public Axioms settings
from [provider configuration](../../docs/configuration.md#provider-settings).
It excludes operator keys and the upstream Axioms client secret.

```sh
docker compose -f deploy/pilot/compose.yaml config --quiet
docker compose -f deploy/pilot/compose.yaml up -d edge plugin
docker compose -f deploy/pilot/compose.yaml ps -a
docker compose -f deploy/pilot/compose.yaml logs edge plugin
```

`config` and `up -d` can succeed while plugin settings are missing. Both services
must stay up without restarting. If the plugin logs `Commerce startup failed`,
check every required setting, the database URL and the migration. If HTTPS does
not work, look for `tls.obtain` errors in the `edge` log. Then check public DNS,
inbound TCP 443, CAA records and outbound access to the certificate authority.
Fix the cause before restarting, because authorities limit failed attempts.

## Verify before inviting anyone

At each approved origin, check the certificate chain and hostname. GET
`/.well-known/oauth-protected-resource/mcp` must report exactly the origin
plus `/mcp` and the installation's sole issuer. An unauthenticated POST to
`/mcp` must return 401 with a Bearer challenge naming that metadata URL.
Repeat after `docker compose -f deploy/pilot/compose.yaml restart edge`.
Verify private administration, no external access to port 3000 or the stores,
and evidence of certificate renewal. Record only sanitized results. Leave
unverified checks open and follow the [supervised protocol](../../docs/plugin/validation.md).

## Rollback

Stop traffic and workers with
`docker compose -f deploy/pilot/compose.yaml stop`. Restore the previous matching
image, its `deploy/pilot` files and consistent database, Vault and key backups.
Unset every `COMMERCE_AXIOMS_*` setting before starting an image without
[public Axioms OAuth](https://github.com/wilsonhj/productai-commerce/pull/53),
which refuses to start with them. Before reopening, reconcile revocations and
allowance debits since the backup for each account and provider. Preserve active
rate limits. If usage for the current UTC day is unknown, keep the affected
source disabled with a zero limit in `COMMERCE_DAILY_LIMITS`.

Discard old approvals. Never replay interrupted requests. Repeat the access
checks and verify that new research requires fresh consent before reopening.
