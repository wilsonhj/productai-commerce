# December 2 kickoff and agent assignments

The coordinator starts from main with Node 24, runs `npm ci` and `npm run check`, and reads the [scope](README.md) and [interface contract](contract.md). Keep one merge owner. All file paths below are proposed implementation paths. Commands labeled as acceptance checks are deliverables for the implementation team.

## Operator preflight · December 2

Teddy’s invitation gives the invited operator until **December 7, 2026** to sign in with the invited account and create a key. It specifies **50 calls a day** for that account. Activate on December 2 to leave time to diagnose access before the December 6 demo. The invitation’s quickstart redirects to the Axioms developer manual. [Keys console](https://console.axioms.ai/account/keys) · [Invitation quickstart](https://developers.product.ai/#quickstart) · [Axioms quickstart](https://developers.axioms.ai/#quickstart)

1. The operator creates the key in the console and sets `AXIOMS_API_KEY` in their local server environment. Other agents use fixtures for development and CI.
2. Open a session on `https://mcp.axioms.ai/mcp/deals`, list tools, and call `axioms_resolve_checkout` once with the selected card’s merchant and limit 3. Record the merchant, time and sanitized result state. A valid empty result confirms access and leaves the actionable-offer demo gate open. A catalog listing alone cannot confirm tool access.
3. Plan live lookups against one account-wide UTC-day allowance. Check for both HTTP 429 and HTTP 200 with tool-level `isError`. Respect any retry delay. If the first call returns `developer_access_required` or `access_pending`, record which one and check the account’s provisioning before trying again. [Provider limits and access](https://developers.axioms.ai/#limits)

## Dispatch order

| Owner | Start condition and owned files | Assignment and handoff |
|---|---|---|
| Coordinator / server | Starts first. Owns src/server.ts, src/contract.ts, src/card.ts, package.json and package-lock.json. | Land the shared types, one reviewed product/merchant pair, route skeleton, adapter injection point and fixture/live mode. Expose lookup(card) and report(merchant, codeRef, outcome) interfaces server-side. Coordinate SDK dependency installation. Run npm run check, verify the old health route, then give every worker the same base commit. Own final route wiring and token lifecycle. |
| MCP integration agent | Starts after shared types. Owns src/deals/ and test/deals.test.ts. | Build the SDK transport, catalog discovery, wrapper decoding, response mapping and feedback acknowledgment check. Return provider references only to the coordinator's server-side layer, which exchanges them for tokens. Use a transport stub in tests. Deliver passing node --test test/deals.test.ts plus a sanitized note with discovery result, observed field names and any discrepancies. Live access is needed only for the discovery/read evidence. |
| Reader agent | Starts after shared types. Owns src/reader/ and test/reader.test.ts. | Build server-rendered product/source/retailer links and progressive browser controls. Implement loading, ordered offers, scoped uncertainty, retry and explicit feedback. Request fixture samples from QA. Deliver passing node --test test/reader.test.ts and a browser walkthrough at phone and desktop widths with keyboard navigation. |
| QA agent | Starts after shared types. Owns test/fixtures/, test/http.test.ts and test/milestone.test.ts. | Supply synthetic provider envelopes and expected internal results to both workers first. Run offline tests against injected adapters, then boot the normal HTTP server and exercise the reader routes. Verify request counts and upstream write counts. Deliver passing node --test test/http.test.ts test/milestone.test.ts and the acceptance results below. |
| Product owner / operator | Works alongside engineering. Owns the operator credential and pilot decision. | Confirm developer access and deals approval, the intended store and any event restrictions. Ask an editor to name a trial placement and confirm attribution terms. Record operator-dependent gates with owner and date. A coding agent can run the offline suite while these are pending. |

Coordinator merges the shared types first, then QA fixtures, adapter and reader, then route integration and end-to-end checks. Workers coordinate type changes through the coordinator before editing against a new contract. If only one engineer is available, follow the same sequence serially and use the Saturday buffer. If access slips, keep implementing the fixture flow and preserve the live gate.

## Shared acceptance cases

Use synthetic input in automated tests, fixed UTC times, and explicit counts at the adapter boundary. For a positive fixture use example.com, two rows in deliberately counterintuitive value order, a query with repeated keys and percent encoding, and distinct per-row dates. Use the public schema to shape the upstream envelope. Use one null reference and one absent timestamp to test missing fields. Label fixture content on every view.

| ID | Exercise through the normal boundary | Passing observation |
|---|---|---|
| A1 | GET and HEAD / and /health, unknown path, unsupported verb | Reader and original health contract work, HEAD has an empty body, 404/405 are preserved. Page load makes zero MCP calls. |
| A2 | Click check twice during a pending response | One lookup for the configured merchant. Loading is announced and the button recovers after completion. |
| A3 | Two Explorer offers, no literal codes, null price | Both rows appear in original order. Source, store scope and per-row dates are visible. Link attributes exactly match their accepted inputs. Independent retailer URL survives all states. |
| A4 | Stale metadata, missing row date, empty list, scoped negative, withheld, untested, unresolved | Test each separately. No invented timestamps, prices or universal negative. A dated store-wide result never asserts item eligibility. |
| A5 | HTTP 200 with tool error, access pending, cap with retry delay, timeout, wrong merchant, unknown schema | Correct contract status/error for each. Live mode stays live. No automatic loop. |
| A6 | Provider text containing markup, an unapproved destination, and client-supplied merchant override | Text is inert, unsafe action disabled, row preserved. Extra input is rejected before a lookup. |
| A7 | Check in fixture mode, follow a reveal link, submit with missing reference or expired/wrong-reader token | Zero upstream writes across all cases. Fixture mode needs no credential. |
| A8 | Explicit confirmed outcome with valid live-mode binding using injected writer | One call with the served merchant and reference. Receipt only after acknowledgment. Repeated request reuses receipt. Concurrent, conflicting and uncertain attempts cannot create a second write. |
| A9 | Keyboard at 320px and desktop, including failure and feedback | All controls reachable, focus visible, status updates announced, no horizontal scrolling. Product and ordinary retailer remain usable without JS. |
| A10 | Operator runs live lookup through reader | Catalog contains the needed tools. Observe one real merchant result with an actionable permitted URL and provider evidence. Compare displayed order and destination locally. Save only redacted evidence. |

## Integration and release

1. On the integrated branch run `npm ci`, `npm run check` and `node --test test/deals.test.ts test/reader.test.ts test/http.test.ts test/milestone.test.ts`. Require zero failed or skipped required cases. QA uses an injected writer for A8. Automated tests must run with network access to the provider disabled.
2. Run `DEALS_MODE=fixture npm start`, open the loopback root, and execute A2–A4 and A9. Exercise the controlled error through a QA-injected failure or the HTTP integration harness. Stop the fixture server before switching modes.
3. Operator supplies AXIOMS_API_KEY through their local environment, runs `DEALS_MODE=live npm start`, and completes A10 in the reader. If the merchant returns no offer, record that result, then preflight one individually selected backup product/retailer pair. Each lookup stays scoped to the selected store. Live write acceptance uses a genuine volunteered outcome only. Record write-path test evidence separately from any real acknowledgment.
4. Lead records commit, Node version, mode, case IDs, pass/fail, observed time, store and accessible tool names. Redact response data and attributed URLs. Mark **offline preview** when A1–A9 pass, **live milestone delivered** when A1–A10 pass, and **pilot agreed** only against the [commercial gate](product-decision.md). If a measured result cannot be obtained, name the blocker and keep the live gate open. Revert to the existing local landing page or fixture mode if regressions prevent a reliable walkthrough.
