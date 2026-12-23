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
node --test test/plugin-service.test.ts test/plugin-parity.test.ts
node --test scripts/validation/plugin-postgres.mjs scripts/validation/plugin-browser.mjs
npm test
```

**Expected evidence**

- The [parity test](../../test/plugin-parity.test.ts) reports **same evidence in six paths**. Check `sonyImport`, `nordMarkets`, `macbookVariants`, `outsideCatalog`, `consent` and `refreshBrief` on both profiles through MCP, REST and the SDK. Missing `TEST_DATABASE_URL` can skip database tests. A skipped suite is incomplete.
- The [browser test](../../scripts/validation/plugin-browser.mjs) exercises both profiles through a loopback HTTPS proxy with JavaScript disabled. Verify login, cancellation, keyboard approval, two reads, settings and disconnect. The [review table](../testing-and-validation.md#48-signed-in-commerce-review) describes the five reader states.
- Check that migrations and concurrent confirmation tests pass. Confirm zero non-loopback connections using the isolated runner's network counters. The [fixture](../../test/fixtures/plugin-service.ts) substitutes the issuer, Vault and provider transports. Never redirect a fixture to a live account.

## Real-chat scorecard

Copy this table into a private record for one immutable revision and image digest. Keep the two installations independent. A second reviewer checks the sanitized evidence.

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

## Supervised checks

Follow the [pilot protocol and case inputs](../superpowers/plans/2026-12-21-hybrid-commerce-pilot.md) after independent privacy and behavior reviews. Obtain operator supervision, invited adult consent, provider rights and a confirmed per-account ceiling including setup and cleanup. Defer optional calls if the safe budget is unknown. Use ordinary web chat and live evidence only.

1. [Connect one deployment](hosts.md) and inspect the four tools. Ask “Preview a new Sony a7 V body in Japan. Show what would be sent and wait.” Open the link, refresh, read status and cancel. Let a second preview expire. Verify zero research calls in both cases.
2. Run the Sony regional, Nord HP, MacBook Pro configuration and unsupported GB dripper cases with fresh approvals. Check the proposed fields and caps before each approval. Retrieve the result twice more. Verify unchanged references and zero extra spend. Confirm no US fallback, substitute variant or promotion on Gemini.
3. Request a comparison, then a brief with reasons, unknowns and a next check. Open a dated seller source and verify the exact product and evidence. Change the baseline and check again. Preserve missing fees, source refusals and uncertainty. Never order, reveal a code or submit feedback.
4. Verify disconnect, purge and rejection of later reads. If host unlink gives no revocation notice, use Commerce disconnect and record the limitation. On a separate workspace verify reads do not extend the 30-minute deadline.

**Pass** requires the sourced comparison and brief, all four cases handled correctly, verified cancellation, repeat reads and disconnect. Record **Blocked** for a verified missing prerequisite or **Fail** for a violated expectation. Record the owner of each issue. Leave untouched rows **Not run**. Require eight passes on the same candidate before claiming full hybrid compatibility.

Record coarse region and eligibility, role, registration method, observed protocol version, tool names, elapsed time, outcomes by case and source, dated source opened, aggregate request deltas, disconnect result and reviewer role. Exclude identities, conversations, credentials, URLs with queries, codes, IDs and raw payloads.
