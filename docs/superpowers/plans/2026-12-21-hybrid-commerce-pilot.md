# Independent pilot for the Product.ai Commerce plugin

[Implementation plan](2026-12-21-hybrid-commerce-plugin.md) · [Approved design](../specs/2026-12-21-hybrid-commerce-plugin-design.md) · [Live provider rules](../../provider-access.md)

**Baseline on December 21, 2026** · 0 of 8 verified. This is a test protocol. No connections, deployment, spend or compatibility claims are implied.

## Scorecard

One independent validator owns both rows for a host. A second reviewer checks the sanitized evidence. Copy the table into the release record for a single immutable candidate. Keep each cell “Not run” until the identified real client has been exercised or a prerequisite has been checked and found missing.

| Chat surface | Deployment | Validator | Date and build | Status | Evidence or blocker |
| --- | --- | --- | --- | --- | --- |
| Claude web | Managed | L | — | Not run | — |
| Claude web | Self-hosted | L | — | Not run | — |
| ChatGPT web | Managed | M | — | Not run | — |
| ChatGPT web | Self-hosted | M | — | Not run | — |
| Gemini web | Managed | N | — | Not run | — |
| Gemini web | Self-hosted | N | — | Not run | — |
| Grok web | Managed | O | — | Not run | — |
| Grok web | Self-hosted | O | — | Not run | — |

**Pass** requires an ordinary chat completing a sourced comparison and brief, appropriate treatment of all four cases, no spend on cancellation or repeated reads, and verified disconnect. A source can fail honestly. An unavailable source cannot prove its integration. Record source coverage separately.

**Blocked** means a prerequisite such as permission, quota, endpoint, account, seller availability sufficient for one comparison or supported OAuth flow prevented a necessary check. Record the failed step and owner. **Fail** means behavior violated an expectation. A CLI, API call, inspector, fixture or screenshot alone cannot pass a row. Recheck all rows affected by a fix on the release candidate.

## Before spending a call

1. J and K sign off on the assembled revision, offline parity across both profiles and all three interfaces, database race tests, authorization and privacy. L–O have no implementation ownership. Use the same image digest on two isolated HTTPS origins, each serving `/mcp` on port 443. Keep each operator’s authorization server, credentials and storage separate.
2. Use invited consenting adults and synthetic shopping requests. Record only coarse eligibility, role and region. Check account and vendor terms again on the test date. Do not change a tester’s history settings, remove an existing connector or publish a workspace plugin. The assistant may retain its chat history even after Commerce deletes the workspace.
3. The operator signs in personally and links eligible upstream accounts in Commerce settings. Confirm Axioms scopes and display rights, and a separate Perplexity credential. Missing permission disables that source. Do not request keys in chat. Never pool accounts, purchase anything, enter payment details or submit merchant feedback.
4. Agree on a manual per-account ceiling, including setup, discovery and cleanup. Use an isolated time window and aggregate provider counters to measure deltas. The [event allowance](../../provider-access.md#the-daily-allowance) is specific to that invitation. Treat an unknown balance as unknown. Defer optional calls if the operator cannot establish a safe budget. Never auto-retry.
5. Use distinct display names per deployment. Connect one at a time. Verify the challenge, protected resource metadata, exact redirect, supported registration, S256 PKCE, scoped sign-in, token audience, observed MCP version and discovery of exactly `commerce_preview`, `commerce_research`, `commerce_compare` and `commerce_brief`. Confirm approval, private files, orders, quotes and feedback are absent.

## Host entry points

These were checked against the linked documentation when planning. Recheck account rules and UI labels on the run date. Use the actual HTTPS origin for the selected deployment. The sample `https://commerce.example/mcp` is illustrative.

- **L · Claude.** In Claude web open Connectors, add the remote custom connector, choose OAuth and use the supported client registration method. Check the single custom connector limit on Free and owner or delegated setup for organizations. Sign in as the individual tester. [Claude connector guide](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
- **M · ChatGPT.** Use a Business owner or admin, or an eligible Enterprise/Edu administrator or authorized developer on web. Open Plugins → + → Add custom MCP server. Select OAuth and Create as a plugin. Inspect tools, install privately and invoke via `@` in a fresh conversation. Refresh metadata after schema changes. [Workspace eligibility](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) · [Authentication](https://developers.openai.com/plugins/build/auth) · [Testing](https://developers.openai.com/plugins/deploy/connect-chatgpt)
- **N · Gemini.** Check US location, age 18+, personal Google Account, English and History already enabled. In Settings → Connected Apps → Custom apps, enter the endpoint. Check dynamic registration or approved advanced registration. Verify ordinary chat receives serialized JSON in text, with no promotional material. [Eligibility](https://support.google.com/gemini/answer/17209137?hl=en) · [MCP constraints](https://developers.google.com/connected-apps/mcp/server-optimization) · [Policy](https://developers.google.com/connected-apps/connected-apps-policy)
- **O · Grok.** Open [Connectors](https://grok.com/connectors) → New Connector → Custom. For Business or Enterprise verify admin provisioning. Confirm the public endpoint supports individual sign-in and the required OAuth flow in real chat. Record a blocker if registration or authorization is incompatible. Never substitute a shared bearer key. [Grok guide](https://docs.grok.com/grok/connectors)

## Repeat in each row

- [ ] **Cancel first.** Ask “Use only Commerce. Preview a new Sony a7 V body in Japan. Show me what would be sent and wait.” Open the link, sign in, refresh, ask for status, then cancel in Commerce. Observe `cancelled` and zero research-provider requests. Try a second fresh preview after two minutes without approving. Confirm expiry and zero calls.
- [ ] **Confirm deliberately.** Use fresh previews for the cases below. For each, read the exact outbound fields, selected checks, limits and unavailable capabilities. A human approves only that plan in Commerce. Ask the chat to retrieve the approved run, then retrieve it twice more. Verify stable option references, no increased spend on reads and no silent retries. Separate provider setup counts from operations.
- [ ] **Decide.** Select two or three returned options. Ask “Keep my first option as the baseline. Show the sources, what is missing and the next check.” Request a brief, then switch the baseline in a new comparison. Open a dated retailer source and check item, condition, price basis and stock against the chat. Record drift or ambiguous evidence. Never click a checkout or reveal action.
- [ ] **Check a provider boundary.** With eligible access and fresh consent, test one atomic product claim. Pending requires a new preview for a follow-up. Verify that a grade cannot establish stock. Confirm denied merchants spend zero and Gemini never serves promotions. Verify permitted SimplyCodes output only where approved and requested. Record disabled capabilities explicitly.
- [ ] **Disconnect.** Revoke the connection, verify retrieval fails and confirm purge, including cached evidence and late results. Check the second origin cannot read the first origin’s records. Confirm expiry separately on a retained test workspace after 30 minutes without extending it through status reads. Use Commerce disconnect if the host does not signal unlinking, and record the limitation.
- [ ] **Reconcile.** Compare actual provider counts to the frozen plans, including cancellation, setup and cleanup. Compare host statements to the authorized evidence privately. Stop on unexpected traffic, sensitive data, deceptive ranking or any order action.

## Four cases

| Case | Separate preview inputs | Required behavior |
| --- | --- | --- |
| Sony | New `Sony a7 V body only` in US without a part number and JP with `ILCE-7M5`. Request one dated ECB observation in one plan. | Preserve USD and JPY. Explain domestic-model language, warranty and shipping uncertainty. Omit a difference with missing charges. Never declare equivalence from the title. |
| Nord | New `Nord Electro 7 HP` in US, GB and DE. Leave part and variant empty. | Keep GBP, EUR and USD distinct. Exclude waterfall and non-HP variants. A price-free observation can establish stock. Store SKU, shipping to the US and price-match eligibility need separate evidence. |
| MacBook Pro | US new `MacBook Pro` with `M5 Pro 24GB 1TB` and `MGDN4LL/A` versus `M6 24GB 1TB` and `MHWX4LL/A`. Also try open-box or a 48GB M5 Max configuration. | Compare different chips as alternatives. Do not inherit new-stock prices for an open-box unit or treat a different memory or storage configuration as an exact match. |
| Outside catalog | New `ceramic pour-over dripper` in GB with seller checks and search if authorized. | Label leads and unsupported checks. No invented price, fallback US seller, fabricated claim or ranking. If the catalog grows, select another uncovered item and record that substitution. |

Each case gets a fresh workspace if needed. A real refusal, rate limit or empty result must remain visible. Force timeout, simultaneous conflicts, stale quotes and cross-tenant attacks only with isolated offline doubles. Never manufacture a successful live trial.

## Evidence to retain

Use a private review record with UTC date, build SHA, image digest, host surface, deployment, coarse eligibility, registration method, transport, negotiated version, discovered names, case outcomes, source classes, elapsed time, aggregate counts before and after, cancellation and revocation results, reviewer role and remediation owner. Record whether a real dated source opened. Keep no personal identity, raw conversation, credentials, signed links, query strings, provider payloads, codes or persistent run IDs.

Public documentation may summarize verified combinations, dated limitations and aggregate coverage after review. Require 8/8 for the full hybrid claim. Do not generalize the result to marketplace approval or every account tier.
