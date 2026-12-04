# Milestone one release verification

**Offline preview passed. Live read verified on December 4; the actionable-offer part of A10 is open.** Implementation commit `1088fc5` was checked on December 1, 2026 using Node 24.20.0 and MCP SDK 1.32.2. The server ran on loopback. The card's configured merchant is focusrite.com. No SimplyCodes quota was consumed.

| Release cases | Evidence |
|---|---|
| A1–A3 · reader, requests, ordering | The normal fixture entry point served the card and health endpoint. Chrome keyboard checks at 320px and 1280px confirmed one lookup from a repeated activation while pending, original offer order, exact link attributes and independent retailer navigation. |
| A4–A6 · evidence, errors, input | Automated cases covered missing dates, all evidence states, tool errors, quotas, timeouts, invalid input and merchant mismatches. The browser showed a controlled failure and a manual retry with an injected adapter. |
| A7–A8 · outcome feedback | Fixture clicks generated zero writes. An injected live-mode writer received a single shopper-confirmed outcome. Tests covered session binding, expiry, conflicts, concurrent submissions, replay and uncertain acknowledgments. |
| A9 · accessibility | Chrome walkthroughs exercised visible keyboard focus, announced updates, mobile width, explicit feedback confirmation, and source/retailer navigation with JavaScript off. |
| A10 · authenticated discovery and merchant read | **Partly passed, December 4, 2026.** Authenticated `tools/list` returned axioms_resolve_checkout, verify_promo_code, get_merchant_codes, get_merchant_verification and report_code_outcome. One reader lookup for focusrite.com returned HTTP 200, state `untested`, tier explorer in reveal mode, evidence dated 2026-10-31 with unmeasured freshness, caveat `unverified_codes`, channels shopper_extension and expert_verification, and zero offers. The browser showed the store, source, evidence date and capsule, with the retailer link intact and no offer actions. **Still open:** no actionable permitted URL was observed because SimplyCodes has no tested offer for this store. Preflight a backup product and retailer pair per the [operator preflight](delivery.md). |

A clean install, `npm run check` and `npm test` passed. The automated suite reported 39 passed, zero failed and zero skipped. Tests use synthetic data and a local SDK transport stub. To complete A10, follow the [operator preflight](delivery.md). Record the date, tool names and sanitized outcome here after the real reader lookup.

## Live observations · December 4, 2026

- **Merchant domain format.** The live answer writes `simplycodes.merchant.domain` as a URL (`http://www.focusrite.com`), not the bare domain the published schema describes. The strict comparison in `src/deals/result.ts` turned a valid answer into HTTP 502 `unavailable`. The comparison now matches hosts while ignoring scheme, `www.`, a trailing slash and case; any other host is still a mismatch. `test/deals.test.ts` covers both directions.
- **Fields beyond the published schema.** The wrapper added `checkout_link_kind`. The nested answer added `attribution_mode`, `deals` and `store_url`, and `platform_origin` was a bare host. The adapter tolerates them. `deals` was not inspected and may hold non-code offers worth showing in a later change.
- **Quota.** Four lookups were spent on December 4 (UTC): the first reader run, which hit the 502; one diagnostic read of the answer structure; one by mistake against a stale server process; and the successful reader run. Handshakes and `tools/list` were also made; whether they count against the 50-call daily cap is unknown.
- **Proxied networks.** Node's built-in `fetch` ignores `HTTPS_PROXY`. Behind a proxy, start the server with `NODE_USE_ENV_PROXY=1` (Node 22.21 or later). A direct connection needs nothing extra.
