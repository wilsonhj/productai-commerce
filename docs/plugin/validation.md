# Verify the Commerce pilot

**Private pilot · 0/8 verified.** A fixture, SDK run or MCP inspector can validate code. Only a supervised session in the named chat can pass a scorecard row.

## Offline verification

Have a second developer check out the candidate SHA in a clean directory. Use Node 24 and the [quick start](README.md#try-it-offline) first. No provider keys or real OAuth accounts are needed. Install dependencies before isolating the runner. For the integration checks, use PostgreSQL 16, OpenSSL, Playwright and Chromium. The [CI job](../../.github/workflows/plugin-postgres.yml) also builds the non-root image and checks the migration command.

For a local POSIX shell, these setup commands assume an empty disposable PostgreSQL database named `commerce_test`, a local `postgres` user able to create schemas and preconfigured loopback authentication. Use your own disposable test role if needed. The fixture requires `127.0.0.1`, an explicit user, a database name containing `test` and no URL options. Keep credentials out of command history.

```sh
export TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/commerce_test
tools="$(mktemp -d)"
npm install --prefix "$tools" --ignore-scripts --no-audit --no-fund playwright@1.56.1
export NODE_PATH="$tools/node_modules"
"$tools/node_modules/.bin/playwright" install chromium
```

If using an installed Chrome instead, set `CHROME_PATH` to its executable and omit the Chromium download. After setup, restrict network access to loopback and run from the checkout root.

```sh
npm run check
node --test test/plugin-docs.test.ts && node scripts/plugin-openapi.ts --check
node --test test/plugin-identity.test.ts test/plugin-service.test.ts
node --test test/plugin-links.test.ts scripts/validation/plugin-browser.mjs
node --test test/plugin-parity.test.ts scripts/validation/plugin-postgres.mjs
npm test
```

**Expected evidence**

- The [parity test](../../test/plugin-parity.test.ts) reports **same evidence in six paths**. Check `sonyImport`, `nordMarkets`, `macbookVariants`, `outsideCatalog`, `consent` and `refreshBrief` on both profiles through MCP, REST and the SDK. Missing `TEST_DATABASE_URL` can skip database tests. A skipped suite is incomplete.
- The [identity tests](../../test/plugin-identity.test.ts) reject the other deployment's MCP audience even for matching synthetic accounts and client IDs. After revocation, a new token needs a newer grant version. Test isolation offline only. Never replay real tokens across deployments.
- The [browser test](../../scripts/validation/plugin-browser.mjs) exercises both profiles through a loopback HTTPS proxy with JavaScript disabled. Verify login, cancellation, keyboard approval, two reads, settings and disconnect. Require all four Axioms connect, renew and disconnect checks across both profiles and both authentication methods. The [link tests](../../test/plugin-links.test.ts) check that renewal invalidates the earlier plan. See the [review table](../testing-and-validation.md#48-signed-in-commerce-review) for the five reader states.
- Check that migrations and concurrent confirmation tests pass. Confirm zero non-loopback connections using the isolated runner's network counters. The [fixture](../../test/fixtures/plugin-service.ts) substitutes the issuer, Vault and provider transports. Never redirect a fixture to a live account.

## Real-chat scorecard

Require one live web chat per assistant and deployment on the same revision and image digest. Copy this template into a private record. Never commit completed rows. Freeze the candidate, policy revision per installation and approved limits before the first run.

| Web chat | Deployment | Status | UTC date and build | Evidence or blocker |
|---|---|---|---|---|
| Claude | Managed | Not run | — | — |
| Claude | Self-hosted | Not run | — | — |
| ChatGPT | Managed | Not run | — | — |
| ChatGPT | Self-hosted | Not run | — | — |
| Gemini | Managed | Not run | — | — |
| Gemini | Self-hosted | Not run | — | — |
| Grok | Managed | Not run | — | — |
| Grok | Self-hosted | Not run | — | — |

Assign one independent validator per assistant to cover both profiles. Start with a managed Claude smoke test to catch shared sign-in issues. Run remaining checks in parallel only with independent quotas. Serialize checks that share a budget.

For each row retain the UTC date, commit SHA, image digest, policy revision, coarse region and eligibility, role, registration method, transport, negotiated protocol version, tool names, outcomes by case and source, time to first comparison, dated source check, aggregate request deltas, cancellation, expiry, cleanup and reviewer sign-off. Exclude identities, conversations, credentials, private links, signatures, queries, codes, persistent IDs and raw payloads from records, logs and CI.

## Supervised checks

Follow the [pilot protocol](../superpowers/plans/2026-12-21-hybrid-commerce-pilot.md) after independent privacy and behavior reviews. Obtain operator supervision, invited adult consent, permission for each source and a confirmed per-account ceiling including setup and cleanup. Leave unapproved sources disabled. Keep privacy settings unchanged. Use ordinary web chat and live evidence only. Never substitute example data, make a purchase, open checkout, reveal a code or submit merchant feedback.

1. [Connect one deployment](hosts.md) and inspect the four tools. Ask “Preview a new Sony a7 V body in Japan. Show what would be sent and wait.” Open the link, refresh, read status and cancel. Let another preview expire after two minutes. Verify zero research requests in both cases.
2. Follow the [exact case inputs](../superpowers/plans/2026-12-21-hybrid-commerce-pilot.md#four-cases) for all four cases in every row. A human reviews the proposed fields, unavailable sources and request caps before each single-use approval in Commerce. Keep promotions disabled.
3. Read an approved result twice more. Verify stable option references and zero incremental calls. Request a comparison, change the baseline and request the brief with reasons, unknowns and a next check. Open a dated seller source and check the exact configuration, condition, price basis and inventory against it.
4. Verify disconnect, purge and rejection of later reads. If host unlink gives no revocation notice, use [Commerce disconnect](README.md#link-and-disconnect) and record the limitation. Verify a separate workspace expires after 30 minutes even with status reads.
5. Reconcile actual requests against approved maxima, including setup, operations and cleanup. Stop on unexpected traffic, wrong identity or exposed data and follow the [operator recovery steps](README.md#troubleshooting).

| Case | Check in every chat |
|---|---|
| Sony a7 V | Approve distinct new body-only US and Japan checks. Keep USD, JPY, dated FX, Japanese language and warranty uncertainty visible. Leave the difference unknown when landed charges are missing. |
| Nord Electro 7 HP | Check the US, GB and Germany. Exclude non-HP variants. Keep US shipping and price-match eligibility unconfirmed without evidence. |
| MacBook Pro | Compare the two specified US 24 GB / 1 TB builds and check a separate open-box unit. Never transfer a new price or availability to an open-box result. |
| Outside catalog | Request a GB ceramic pour-over dripper or document a different uncovered item. Require honest missing coverage without a US fallback. |

## Release decision

Have a second reviewer check the evidence and sign off privately. Leave untouched rows **Not run**. Mark missing prerequisites **Blocked** with the owner and step. Mark violated behavior **Fail** and assign an owner. **Pass** requires all four cases handled correctly, a sourced comparison and brief, zero spend on cancellation, expiry and repeat reads, reconciled counts and verified cleanup.

Require eight distinct reviewed passes for the four-assistant hybrid claim. Rehearse the decision on a private copy by replacing one row with a duplicate, then testing a simulated row and a changed digest separately. Withhold the claim in each case. Discovery, fixtures, SDK runs and seller-only rehearsals cannot substitute for a live pass.

**Record Axioms coverage separately.** Require a successful [real grant and approved claim](README.md#link-and-disconnect) with a verified dated result on each installation before claiming that integration. Keep unavailable sources visible even when a chat passes. Revalidate affected rows after changes. A new revision or image digest requires a new scorecard. Version and tag only through the separately approved release process.
