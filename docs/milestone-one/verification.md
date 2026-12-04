# Milestone one release verification

**Offline preview passed. Live acceptance is open.** Implementation commit `1088fc5` was checked on December 1, 2026 using Node 24.20.0 and MCP SDK 1.32.2. The server ran on loopback. The card's configured merchant is focusrite.com. No SimplyCodes quota was consumed.

| Release cases | Evidence |
|---|---|
| A1–A3 · reader, requests, ordering | The normal fixture entry point served the card and health endpoint. Chrome keyboard checks at 320px and 1280px confirmed one lookup from a repeated activation while pending, original offer order, exact link attributes and independent retailer navigation. |
| A4–A6 · evidence, errors, input | Automated cases covered missing dates, all evidence states, tool errors, quotas, timeouts, invalid input and merchant mismatches. The browser showed a controlled failure and a manual retry with an injected adapter. |
| A7–A8 · outcome feedback | Fixture clicks generated zero writes. An injected live-mode writer received a single shopper-confirmed outcome. Tests covered session binding, expiry, conflicts, concurrent submissions, replay and uncertain acknowledgments. |
| A9 · accessibility | Chrome walkthroughs exercised visible keyboard focus, announced updates, mobile width, explicit feedback confirmation, and source/retailer navigation with JavaScript off. |
| A10 · authenticated discovery and merchant read | Pending the operator’s approved local credential. No tools were enumerated on the real account. Availability of the expected tools, the returned merchant identity, offer evidence and exact reveal host still require one authorized live session. |

A clean install, `npm run check` and `npm test` passed. The automated suite reported 39 passed, zero failed and zero skipped. Tests use synthetic data and a local SDK transport stub. To complete A10, follow the [operator preflight](delivery.md). Record the date, tool names and sanitized outcome here after the real reader lookup.
