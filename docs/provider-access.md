# Provider access

Live store savings and product claim checks use separate Axioms.ai MCP sessions. Local buying research uses its own search credential.

## Private Commerce plugin

The [separate HTTPS service](plugin/README.md) uses individual provider links. Confirm usage and display rights before enabling any source. Never pool keys, forward a Commerce bearer token to an evidence provider or put credentials in chat. [Provider settings](configuration.md#provider-settings) specify the OAuth callback and the single-operator exception.

| Approved source | Maximum research traffic for one preview |
|---|---|
| Perplexity | One search with the exact terms, requested market and displayed search filters and limits. Results are leads. |
| Sellers | One anonymous GET per named approved page. A search result cannot authorize a new destination. |
| Axioms | One category guidance request, atomic product claim or follow-up using its private check reference. A follow-up needs fresh approval after the wait. |
| SimplyCodes | One lookup for the chosen domain and, only if separately listed, one verification. Requires explicit merchant, host and scope permission. Always disabled on Gemini. No feedback or checkout. |
| ECB | One GET for the daily rates table with no shopper fields. |

Each enabled Axioms or SimplyCodes session can also spend one initialization, one initialized notification, one stream request and one cleanup. SimplyCodes allows up to ten discovery requests. In the private Commerce plugin, a first Axioms check therefore needs four requests and a first SimplyCodes check five, and no session opens when less than that is left for the day. Every request counts toward its provider's daily ceiling, shared across clients for the account. Respect rate-limit holds. A local ceiling cannot establish the provider's remaining balance.

PostgreSQL holds the plan, references, normalized evidence and comparison inputs. Unused previews last at most two minutes. The workspace ends 30 minutes after first activation. Reads never extend it. A new run needs at least four minutes remaining, so its calls cannot outlast the workspace. Access ends at expiry, with cleanup on startup and each minute. Encrypted grant proofs expire with access. Grant versions and revocation records prevent reuse. Daily counters survive disconnect, with active rate-limit holds retained as needed.

Provider secrets in Vault can outlive a workspace. [Disconnect](plugin/README.md#link-and-disconnect) or an authenticated issuer notice to `POST /auth/revocation` revokes that grant and schedules permanent secret deletion. Cleanup retries on failure. Operator environment credentials and host chat history require separate controls. Keep only aggregate counts, error classes and timing in telemetry.

## What the application calls

| Item | Value | Where |
|---|---|---|
| Endpoint | `https://mcp.axioms.ai/mcp/deals` (SimplyCodes verified deals) | `src/deals/live.ts` |
| Transport | MCP over Streamable HTTP, using the official TypeScript SDK | `package.json` |
| Lookup tool | `axioms_resolve_checkout`, called with the card's store domain and `limit: 3` | `src/deals/live.ts` |
| Store check tool (optional) | `get_merchant_verification`, called with the card's store domain, after checkout starts when discovery finds it | `src/deals/live.ts` |
| Feedback tool | `report_code_outcome`, called only for a shopper-stated outcome | `src/deals/live.ts` |
| Credential | `Authorization: Bearer <key>` from `AXIOMS_API_KEY` | server environment only |
| Local product claim | `axioms_check` at `https://mcp.axioms.ai/mcp` with the same server-side Axioms key | `src/engine/truth.ts`, `src/claims.ts` |
| Local reference rates | One anonymous GET to the [ECB daily XML feed](https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml) on request. No credentials, shopper data, currency selection or search allowance. [Cache and expiry](api.md#reference-rates) | `src/reference-rates.ts` |
| Local research, default | Perplexity Search at `https://api.perplexity.ai/search` with `PERPLEXITY_API_KEY` | `src/comparison.ts`, `src/perplexity.ts` |
| Local research, optional | Set `COMPARISON_PROVIDER=serper` to use `https://google.serper.dev/shopping` and `https://google.serper.dev/search` with `SERPER_API_KEY` | `src/comparison-settings.ts` |

Axioms uses the same server-side key for SimplyCodes and the Truth Graph at `https://mcp.axioms.ai/mcp`. Check the account’s access to each service separately.

**Check product claim** sends the public catalog statement and the card’s public manufacturer link to Axioms, as one `claim` string: the statement, a space, then the link. The published `axioms_check` schema has no separate field for a product link alongside `claim` (`url` is an alternative to `claim` and answers `not_covered`), so the link travels in the claim text. A follow-up uses the server-held check ID. Each requires a click. Count the separate session setup, checks and shutdown against your ledger. The local limit of ten check attempts per server start is independent of the account allowance.

**Find buying options** sends up to three requests to the selected search provider. Camera and keyboard comparisons can also read up to six fixed retailer pages. Only requested markets are contacted. A Germany-only Nord comparison checks Thomann Germany even when the shopper requests US delivery. A US-only request excludes the German export page. Excluding a supported camera model also removes its seller checks. If exclusions leave no supported target, choose a market or model before trying again. The separate retailer check covers the entire card. Only the retailer policy query includes an optional ZIP. Search and the optional Claude advisor have separate usage terms. See [configuration](configuration.md#comparison_mode).

**Check retailer pages** uses anonymous HTTPS GETs to fixed catalog URLs for all six cards. Each request has a six-second deadline and a 4 MiB response limit. The server sends no credentials, shopper fields or cookies and follows no redirects. A page can block access or omit usable structured data. Follow the seller link to verify a price or availability. See [supported cards and limits](api.md#post-apiretailerscheck).

Three provider facts shape store savings.

- **Deals are reveal-only.** The card never receives or shows a code. An offer links to SimplyCodes, where the shopper reveals it.
- **Lookups take an exact store domain or a full brand name.** Each card names its store by exact domain, such as `guitarcenter.com`.
- **The answer is for the store.** The card says so in every state.

Consult the [provider manual](https://developers.axioms.ai/) and its [machine catalog](https://developers.axioms.ai/tools.json) before relying on a field or an entitlement.

The local purchase-case server uses the Truth Graph for guidance and claim checks. See [the purchase-case rules](product-rules.md#what-category-guidance-may-be-used).

## Keys

**Do not share the operator's API key.** The provider's rules say keys are per developer and must not be shared or resold, and that each caller attributes calls to their own key. A shared key also draws on one account's daily cap, and revoking it cuts off everyone at once.

To get your own:

1. Create an Axioms.ai account and request developer access at the [console](https://console.axioms.ai/).
2. Create a key at [console keys](https://console.axioms.ai/account/keys).

Keep it safe:

- Set `AXIOMS_API_KEY` in your shell, an [ignored local settings file](configuration.md#local-credentials) or a host’s secret store. Local web startup reads `.local.env` before `.env`.
- Never commit a key, bake one into an image, or paste one into an issue, pull request, chat or log.
- The server never logs or returns the key. In pilot mode it refuses to start if the key equals the guest passphrase or the operator token.
- If a key is exposed, revoke it in the console and create a new one.

## Working without a key

Fixture mode needs no credential. Claim checks are hidden. Offline tests exercise their states with stubs.

1. Install dependencies with `npm ci`. Run `npm run check` and `npm test` offline. The tests use a transport stub.
2. `npm run demo` serves labelled **Example data** and skips both environment files.
3. For a live check of your branch, ask the operator to run it with their own key and record the result.

Automated agents and CI should stay in fixture mode. Run live checks by hand.

## The daily allowance

The operator's invitation allows **50 calls per UTC day** for the account. The day rolls over at 00:00 UTC, which is **4:00 pm Pacific Standard Time**.

What is and is not known:

- The provider gives no reading of calls remaining.
- It is not known whether session setup and discovery count as calls. Count conservatively: treat every outbound HTTP request as one call.
- The cap is per account. Other tools using the same key draw on it too.

### What one check costs

The table covers store savings with one discovery page. The deals session searches first for the required checkout and reporting tools. Checkout starts before any extra pages for optional verification. Count one more HTTP request per extra page, up to ten pages total per session. If the provider loses the session, the next action opens a new one. The failed call is never replayed.

| Action | Requests |
|---|---|
| First check after the server starts (opens a session: initialize, initialized, the standing stream, tool discovery, then the lookup and the store check) | about 6 |
| A further check while the session is open, with no reusable answer | 2 |
| A check that reuses a stored answer | 0 |
| A check while the server holds lookups after a provider rate limit | 0 |
| A check that times out | Only the requests already sent, with no cancellation request. If the session was still being opened and the provider had issued a session id, one more: the `DELETE` that ends that session. |
| A feedback report with an open session | 1 |
| Stopping the server | 1 per open session with a session ID |

So a rehearsal of one cold check, one warm check and a shutdown is about nine requests. The store check calls `get_merchant_verification`; the organizers say it does not count toward the promo cap, which has not been verified. If the provider does not list that tool, it is skipped and a check costs one request fewer.

Answer reuse is controlled by `LOOKUP_CACHE_SECONDS` (default 900, and 0 turns it off). Two cards for the same store share one stored answer. See [configuration](configuration.md).

### Keep a ledger

For any event, write down each use as it happens: who, the UTC time, what was run and the request count from the table above. "Remaining" is 50 minus everything since 00:00 UTC. If you do not know what else used the key, the remaining allowance is unknown, and a pilot should then run with no guest live allowance.

In pilot mode the server enforces its own ceiling, `PILOT_REQUEST_LIMIT`, on outbound requests for that process, and the operator can read the running count from `/api/metrics`. That ceiling protects the account from guests. It does not know about calls made elsewhere.

## Behind an outbound proxy

Node's built-in `fetch` ignores `HTTPS_PROXY` unless `NODE_USE_ENV_PROXY=1` is set. Without it, a live check behind a corporate or sandbox proxy fails and the card reports an access or availability error. Set it in the shell that starts the server, for example `NODE_USE_ENV_PROXY=1 DEALS_MODE=live npm start`. It has no effect in `.env`: Node reads it before it loads that file (observed on Node 24.23).

## When a live check fails

| What the card shows | Likely cause | What to do |
|---|---|---|
| "Store checks require SimplyCodes access." (HTTP 403, `access`) | No key, a rejected key, or the account lacks the deals tools | Check `AXIOMS_API_KEY` is set for the server process and the account is approved. |
| "SimplyCodes is limiting store checks." with a wait in seconds when the provider gives one (HTTP 429, `rate_limited`) | The provider's burst or daily cap | Wait for the stated delay. If it is the daily cap, it lifts at 00:00 UTC. After a rate limit the server holds lookups until the provider's delay has passed, or for 30 seconds when the provider gave none. Until then it answers every check that needs the provider with `rate_limited` and the remaining seconds, and sends nothing, so checking again early costs no calls. The hold is per process, keeps the longest delay the provider asked for, and ends by time alone or on a restart. |
| "This pilot has used its store checks for now. You can still visit the retailer." (HTTP 429, `pilot_budget_exhausted`) | The process reached `PILOT_REQUEST_LIMIT` | Restart with a new allowance if the ledger permits. |
| "The store check is unavailable. You can still visit the retailer." (HTTP 502 or 504, `unavailable`) | Timeout after 10 seconds, a malformed answer, or an expired provider session | Check once more; an expired session is reopened on the next check. |

The exact wording for each state is in the [validation guide](testing-and-validation.md).
