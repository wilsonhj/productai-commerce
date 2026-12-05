# Reader, server and provider contract

These are proposed application interfaces for the first implementation. Source of record for upstream field names is the provider's public machine catalog, accessible on December 1. Its checkout wrapper leaves the nested payload loosely typed. Validate that payload against the documented merchant-codes schema and confirm it on the approved account. [Machine catalog](https://developers.axioms.ai/tools.json) · [Provider manual](https://developers.axioms.ai/)

## Runtime boundary

Keep the current Node 24 server on loopback and preserve GET/HEAD behavior for the reader and health routes. Add same-origin JSON POST routes below. The browser provides only the card ID or feedback token and outcome. Reject unknown keys, unknown cards, cross-origin browser writes and non-JSON bodies before provider access. Keep host/origin checks tied to the configured loopback origin. Return JSON with Cache-Control: no-store on both routes. Use a 4 KiB request limit. Keep the server credential, tool selection, merchant identity and allowed destination hosts in server configuration. Suggested local settings are DEALS_MODE=fixture (default) or live, and AXIOMS_API_KEY for live use. Missing credentials in live mode produce an access error.

The server-owned card record has id, productName, claim, sourceUrl, retailerUrl and merchant. Keep the editorial URL verbatim, including its query. Resolve the card to one configured merchant. The initial fixture and live adapter expose the same lookup method and use the same renderer.

## POST /api/offers/check

Request: `{"cardId":"scarlett-2i2"}`. A successful lookup returns HTTP 200 with this internal model. The type names and state names below belong to this project. Milestone two adds offer terms, `deals` and `checkedAt`; `src/contract.ts` holds the current types.

```ts
type SourceMode = 'fixture' | 'live'
type Offer = {
  title: string
  testStatus: 'green' | 'yellow' | 'red' | 'untested'
  testedAt: string | null
  destination: string | null
  feedbackToken: string | null
}
type Lookup = {
  mode: SourceMode
  merchant: string
  state: 'offers' | 'empty' | 'scoped_negative' | 'untested' | 'withheld' | 'unresolved'
  capsule: string | null
  channels: string[]
  caveats: string[]
  evidenceAt: string | null
  freshness: 'measured' | 'stale' | 'unmeasured'
  checkoutLink: string | null
  offers: Offer[]
}
type LookupError = {
  mode: SourceMode
  error: 'invalid_request' | 'access' | 'rate_limited' | 'unavailable'
  retryAfterSeconds?: number
}
```

Integration owner uses the official TypeScript MCP client with Streamable HTTP at the deals listing. Confirm a compatible SDK release and lock its resolved version at implementation. Connect with the developer's Bearer token, negotiate the session, retain its ID and confirm the required tools via tools/list. The only lookup call is axioms_resolve_checkout with the configured merchant and limit 3. Handle JSON or SSE via the SDK. Bound each shopper operation to 10 seconds. Check transport, JSON-RPC errors and tool isError before decoding structured output or a single documented JSON text result. Avoid automatic retries on a quota-limited call. [Connection and access](https://developers.axioms.ai/)

| Upstream condition, in evaluation order | Service and UI behavior |
|---|---|
| Invalid input, media type or size | HTTP 400/415/413 and invalid_request. Unknown card returns 404. Zero provider calls. |
| Credential, approval or scope missing | HTTP 403 and access. Explain that store checks require access. |
| Burst or daily cap | HTTP 429 and rate_limited. Surface provider retry delay when usable. Keep a manual retry available after that delay. |
| Failure, unknown contract/status, malformed body, merchant identity mismatch | HTTP 502 and unavailable, or 504 for timeout. Preserve ordinary retailer action. Never follow a provider-suggested endpoint automatically. |
| Wrapper unresolved or explicit merchant miss | 200 unresolved, no offer actions. For another refusal, map a known reason above or use unavailable. |
| Valid payload | Require contract axioms/1, status ok and merchant matching the configured domain or an explicitly reviewed alias. Validate offers, metadata and known verdict. Pass dated capsule and caveats as inert text. Map meta.verified_at to evidenceAt and meta.freshness to freshness. Keep dates null if absent. |
| CONFIDENT_NO, UNTESTED or WITHHELD | Use scoped_negative only with actual observed channels. Use untested or withheld for those two verdicts. Omit action links for these states. Contradictory positive offers or an unscoped negative give unavailable. |
| VERIFIED_OK | With rows, state offers. For a valid empty array, state empty. Preserve original order and quantity. Display each row's reported test status and its own last_verified_at. Missing title becomes “Store offer.” The overall check time never replaces a row date. |

For unresolved use null text, links and dates, empty arrays and unmeasured freshness where upstream evidence is absent. For an offer, use its reveal_url when supplied, otherwise its store_url. Pass the wrapper checkout_link as the top handoff only in the offers state. A link matching the first row can use one control. Validate HTTPS destination hosts against exact merchant/provider hosts reviewed in preflight, reject embedded credentials, and retain the exact accepted string including encoded query parameters. For a disallowed URL disable that action and retain the row in its original position. Render evidence staleness next to the date and preserve the meaning of caveats. An offer is for the merchant. Price and savings totals have no place in this response. [Offer and wrapper fields](https://developers.axioms.ai/tools.json)

### Example contract fixture

The QA owner can use this as the expected browser response for one synthetic lookup. The missing date applies only to the second row. Both offer controls use the original strings. Fixture feedback is unavailable.

```json
{
  "mode": "fixture",
  "merchant": "example.com",
  "state": "offers",
  "capsule": "Illustrative store-level evidence.",
  "channels": [],
  "caveats": [],
  "evidenceAt": "2026-11-30T18:00:00Z",
  "freshness": "measured",
  "checkoutLink": "https://example.com/reveal?a=2&a=1&ref=x%2Fy",
  "offers": [
    {"title":"Example offer A","testStatus":"green","testedAt":"2026-11-29T12:00:00Z","destination":"https://example.com/reveal?a=2&a=1&ref=x%2Fy","feedbackToken":null},
    {"title":"Example offer B","testStatus":"yellow","testedAt":null,"destination":"https://example.com/store","feedbackToken":null}
  ]
}
```

## POST /api/outcomes

Request: `{"feedbackToken":"<opaque>","outcome":"worked"}`. Allowed outcomes are worked, failed, expired and not_applicable. Render a confirmation naming the offer and selected outcome. For this local milestone the server holds short-lived, random tokens in memory, bound to the current reader session (HttpOnly same-site cookie), developer principal, merchant and non-null provider code_ref. Expire after 30 minutes or process restart, purge expired entries, and omit the token from fixture responses. Never accept the provider reference or merchant from the browser.

Atomically mark the token in-flight before calling report_code_outcome once. Send only original merchant, code_ref and explicit outcome. Acknowledged response with recorded=true and matching outcome returns HTTP 200 `{"status":"recorded"}`. Cache that receipt until token expiry. Same-outcome repeats return it. Reject conflicting or concurrent submissions with 409. An invalid, expired, fixture or wrong-session token returns 404 with zero writes. For a timeout or ambiguous acknowledgment, mark the token uncertain, return 502 `{"status":"unknown"}`, and suppress resubmission for its lifetime. Show “Could not confirm receipt.” Record a definitive access refusal as 403. Fixture feedback can be tested through an injected recording stub in tests only. The production fixture mode cannot construct a live writer. [Provider feedback contract](https://developers.axioms.ai/tools.json)

Log operation name, duration, local state and status only. Keep session IDs, credentials, codes, link queries and raw payloads out of browser responses, logs and test artifacts, except for the approved outbound link itself in the reader response. Use reserved example domains in fixtures. Close the SDK session on shutdown. Restarting the local process clears live bindings.
