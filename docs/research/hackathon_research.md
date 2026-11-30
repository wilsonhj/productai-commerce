# Product.ai, Axioms.ai, SimplyCodes MCP & the Truth Graph
## Hackathon research and coding-agent implementation brief

Research date: November 30, 2026 (Pacific time).
Event: Holiday Shopping MCP Hackathon, December 6, 2026.
Audience: founder, technical lead, implementation agents, QA agents, demo team.

## 1. Executive summary

Build a focused checkout-confidence client, not a general shopping search engine. The event specifically asks for a live holiday shopping client using SimplyCodes MCP. Its strongest documented capabilities are merchant-specific, evidence-dated promo-code retrieval, checking a shopper-supplied code, and collecting actual outcomes. It is not a live product-price API, a product catalog, or a cart-specific savings guarantee. [web:19][web:9]

Recommended concept (our strategic recommendation, not an organizer requirement): **Holiday Checkout Copilot**. A shopper names a store, optionally pastes a code and cart subtotal, and receives the provider-ranked offers, dated evidence, a clear next action, and a one-tap outcome report. It should make “no verified savings found in the observed channels” a useful answer rather than a failure. Add Truth Graph claim checking only after access and plan eligibility are confirmed.

Critical findings:

1. The developer site documents two endpoints: SimplyCodes at `https://mcp.axioms.ai/mcp/deals` (`promo_codes`) and Truth & Verification at `https://mcp.axioms.ai/mcp` (`fact_checking`). An alternate MCP-hosted manual still describes one endpoint for all seven tools. Treat the developer site as the working integration reference, but confirm with authenticated `tools/list` before implementation. [web:9][web:3]
2. Explorer access does not imply access to every capability. SimplyCodes needs manual approval; fact checking is invite-only; `axioms_check` additionally says Builder tier and above. The event promises Explorer ($0), not a blanket fact-checking entitlement. [web:19][web:9]
3. Free-tier offer responses provide `reveal_url`, not necessarily a literal code. A free-tier MVP must work with a reveal-link handoff. Preserve returned URLs and offer order unchanged. [web:9]
4. `axioms_resolve_checkout.price` is always null. SKU-only checkout resolution is unresolved. Claim-checking by URL or SKU returns `not_covered` with `spec_index_unbuilt`. Do not build your core demo around those paths. [web:9]
5. The Truth Graph is a maintained evidence corpus of checkable statements, not an infallible oracle. Its public method uses independent research, opened-source checking, cross-run comparison, rival-model challenge, and deterministic grading. Its underlying database technology and full internal graph schema were not established by the reviewed material. [web:10][web:4]

## 2. Scope, evidence quality, and completion boundary

Read in full: the main developer documentation, the alternate MCP-hosted developer manual, Product.ai’s homepage and Truth Graph/buying-guide page, Axioms.ai’s homepage and ADP methodology, and the two foundational whitepapers on axiomatic intelligence and SimplyCodes verification. Also read Product.ai’s machine-readable index and the live Luma event page. The developer manual covers quickstart, chat clients, coding clients, hosted model integrations, raw protocol, JavaScript/TypeScript/Python examples, testing, OAuth, API keys, all seven tool input schemas, verdicts, endpoints, access, limits, and fair use. [web:9][web:3][web:2][web:21][web:4][web:10][web:22][web:23][web:20][web:19]

This is not a claim that every documentation artifact was accessible. Fetches of `developers.axioms.ai/llms-full.txt`, `/index.md`, `/tools.json`, and MCP listing/server metadata failed in this research environment. The main HTML manual was accessible and included all seven input schemas, but the standalone complete output-schema catalog could not be inspected. No authenticated MCP request was executed; no key was supplied. Examples below are implementation guidance, not tested integration results.

Source hierarchy used for implementation decisions:

1. Future authenticated discovery and actual responses on your approved account (not yet performed).
2. Detailed developer documentation for current documented behavior.
3. Current methodology and published consumer surfaces for epistemic semantics and public coverage.
4. Older whitepapers for architectural intent, not guaranteed runtime contracts.
5. Marketing statements and team biographies as self-description, not independent validation.

Most available sources are first-party. Cross-page comparisons verify consistency of published claims, not independent performance. No independent audit of the production graph or coupon-verification engine was established.

## 3. Hackathon requirements and delivery implications

The event is Sunday, December 6, 2026, 10:30 AM–6 PM PT at 12100 Wilshire Blvd., Suite 950, Los Angeles. Teams may have up to four people. The build prompt permits agents, extensions, custom MCP tools, or lightweight web apps, but requires a better holiday shopping experience using SimplyCodes MCP. Approved builders receive Explorer ($0); affiliate revenue sharing is optional after the event. [web:19]

The prize is an invitation to a paid three-week January mission, subject to scope alignment. It is not a specified cash prize or guaranteed employment. Builders retain what they create; organizers retain their platform/API IP; any mission has separate terms. The event page does not settle pre-event coding rules or detailed commercial-license terms. [web:19]

Schedule: kickoff 11 AM; build starts 11:15 AM; lunch 1:30 PM; soft build stop 3:15 PM; demos 3:45 PM; awards 4:45 PM. This is roughly four hours from sprint start to soft stop, including lunch. Prioritize a small complete interaction over a broad architecture. [web:19]

Judges listed by the event: Isaac Sornborger, Dakota Nunley, Jessica Ho. Their event roles respectively emphasize MCP engineering, SimplyCodes search product, and commerce/buying guides. There is no published scoring rubric on the reviewed event page. The following inferred priorities are recommendations, not secret judging criteria: reliable tool use, lower shopper effort, visible evidence, honest uncertainty, and a plausible continuation path. [web:19]

## 4. Company and product map

- Axioms.ai: research and verification infrastructure, including the Truth Graph, ADP methodology, Truth Packs, and developer gateway.
- Product.ai: consumer shopping intelligence surface powered by the graph; public buying guides and a private-beta claim checker.
- SimplyCodes: checkout savings verification service; the source behind the promo-code MCP tools.
- Demand.io, Inc.: the legal entity identified by current Axioms.ai documentation. Product.ai also describes its history as formerly Demand.io. Use current product names in the demo; do not infer a complicated legal ownership chain from inconsistent historical branding. [web:4][web:2][web:9]

Distinguish three kinds of knowledge:

| Kind | Example | Appropriate source |
|---|---|---|
| Durable category mechanism | What determines headphone isolation | Truth Graph / dated source-checked category evidence |
| Ephemeral checkout verdict | Whether a code has tested successfully recently | SimplyCodes dated verification |
| Live cart arithmetic and applicability | Whether this shopper saves exactly $18 now | Actual cart observation or a separately justified calculation |

A category axiom does not prove a specific SKU has a feature. A code tested on some cart does not prove it works on every cart. Neither proves a current market-low price. These distinctions follow from the documented scope and admitted verification limits. [web:9][web:10][web:22]

## 5. How the Truth Graph works

### 5.1 The unit of knowledge

An “axiom” is the company’s name for a concise, checkable statement about how something works. It is not an unquestionable mathematical axiom. Statements are organized by domain, entity, and the specific question answered. Records retain opened primary-source URLs, checking history, standing, check date, recheck schedule, and “what would change it.” Revisions and recheck requests are part of the published design. [web:4][web:10]

Conceptual structure (our model of the documentation, not the actual database schema):

```text
Domain/category -> question -> scoped statement
                              |-> primary sources / supporting passages
                              |-> research, source-check, compare, challenge trail
                              |-> standing + evidence tier
                              |-> checked date + recheck cadence
                              |-> falsifier / revision history
```

No reviewed source establishes Neo4j, RDF storage, a public SPARQL endpoint, the full edge vocabulary, embedding model, or a downloadable complete graph. Public JSON-LD supports machine-readable publication but does not establish backend storage technology. [web:21][web:4]

### 5.2 Offline construction: ADP v4.5

The methods page describes four adversarial checks followed by a fifth grading step:

1. Research: six deep-research systems across competing providers investigate primary sources independently, including refute-first passes.
2. Source check: figures, dates, mechanisms, and scope conditions must be supported by opened primary pages. Unsupported details are removed. The page says code retains supporting quotations only if they match stored page text verbatim.
3. Compared: compare findings and underlying studies across runs; retain convergence, disagreement, and scope limits.
4. Challenge: another company’s AI tries to refute the surviving statement, focusing on weak evidence, omitted caveats, and overbroad scope.
5. Graded: deterministic code assigns standing and tier from the checks. Credible disagreements remain unsettled rather than being forced into a verified consensus. [web:10]

This is an evidence-processing pipeline, not “six models vote and the majority becomes true.” Research-run agreement is useful only alongside source confirmation and challenge. Even so, different models can share training data, sources, and mistakes; model diversity alone is not proof of independent scientific evidence. The latter is our methodological caution.

### 5.3 Standing versus tier

- Verified / Forged: generally three or more independent runs or providers converged, sources were confirmed, and the statement survived challenge.
- Verified / Probable: two runs converge with qualified scope; the methods page describes a third surfacing boundary conditions.
- Signal: a single-run candidate, unverified until corroborated.
- Not settled: credible primary studies disagree; competing evidence is retained. [web:10][web:9]

Do not convert Forged or Probable into invented percentages. These are provenance categories, not documented calibrated probabilities in the current MCP contract. The older whitepaper discusses confidence probabilities conceptually; that does not make a numeric confidence field universally available. [web:23][web:9]

### 5.4 Maintenance and freshness

Current documented rechecks: Stable within 12 months; Seasonal within 6 months; Volatile within 90 days. Daily prices and active recalls require real-time lookup rather than assuming stored axioms are current. Records identify evidence that would overturn them. [web:10]

The older whitepaper emphasizes signal-gated re-verification and mutation triggers, while the current methods page also specifies clocks. Treat these as architectural evolution or complementary mechanisms, not proof that every claimed trigger is live in the public API. [web:23][web:10]

### 5.5 Runtime use

```text
Shopper question
  -> ground(category/topic, optional context)
  -> generate a constrained draft using returned laws and gates
  -> check(specific factual claim)
  -> pending? poll check_id after retry_after_ms
  -> show atomic verdicts, caveats, evidence tier and expiry
  -> separately retrieve SimplyCodes offers for the named merchant
```

`axioms_ground` returns a pre-built short Truth Pack: at most ten laws and four elimination gates, including axiom identifiers, tier and layer. It makes no model call for the pack. Optional `context` puts relevant laws/gates first and adds a `CONSULT_FOCUS` line; it is not documented as fresh research. Unserved categories return `not_covered` / `shelf_not_served`. [web:9]

`axioms_check` grades atomic claims against the graph. Exact-text cached checks can return immediately; new checks run in the background. The outer job status and each atomic claim’s evidence state are separate concepts. Never turn `pending` into a positive verdict. [web:9]

Portable comprehensive domain Truth Packs and the short runtime pack are related but not identical products. The homepage describes a sample and waitlisted full domain packs; the tool describes a bounded prompt-ready response. [web:4][web:9]

### 5.6 Why this differs from ordinary RAG

The distinction is principally upstream curation: reconcile claims and scope before retrieval, rather than only retrieving raw passages and asking a model to reconcile them at answer time. It can still participate in a retrieval-augmented application. Do not frame this as a proven elimination of hallucinations, formal truth proof, or a guarantee that every retrieved law applies to a specific product. [web:4][web:10]

### 5.7 Coverage numbers need denominators

Axioms.ai reports 61,604 distilled statements indexed across 220 categories, counted October 2026 and being expanded/reverified to ADP v4.5. Product.ai’s public buying-guide surface reports 1,305 source-checked findings in 16 published categories, with 47 more in research. These are different published counts, not interchangeable statements of current API coverage. The older llms index still names only a few categories. Do not promise 220 fully served, source-checked MCP categories; probe your selected category. [web:4][web:21][web:20]

### 5.8 Evidence limitations

The methods page reports internal evaluations: a source-supported statement count improved from 13/32 to 26/32 in one topic, and an earlier-version benchmark had 289/366 statements supported by both cross-lab judges. These are company-reported experiments, not production SLAs or independent audits. The homepage also reports uneven grounding gains across models. A winning demo should show inspectable evidence and graceful uncertainty, not claim perfect accuracy. [web:10][web:4]

## 6. How SimplyCodes verification works

The verification whitepaper describes three evidence channels: automated checkout tests, a trust-weighted human verifier network, and actual extension-user checkout signals. Automated testing uses deterministic platform adapters, heuristic UI detection, and AI-assisted navigation as fallbacks. Tests capture outcomes and evidence; human reports are weighted by trust and consensus. [web:22]

The architecture separates witness from judge: a sensing event captures an observation, while downstream logic computes a verdict. The whitepaper describes event-derived health scores using freshness, outcome, verifier trust, merchant behavior, and code-type decay. It also describes next-generation event-sourced infrastructure under shadow-mode validation. Do not assert the entire future architecture has completed production migration. [web:22]

Important admission: the whitepaper distinguishes code existence/function from applicability to this shopper’s cart, and says precise discount arithmetic and contextual applicability were development areas. A merchant may recognize a code while the test cart does not meet its conditions. Current API wording is stronger (“tested at checkout and working”), but does not remove all cart constraints. Show “recently tested” rather than “guaranteed for your cart.” [web:22][web:9]

The “Confident No” product philosophy is useful, but current API semantics are narrower than some whitepaper rhetoric: `CONFIDENT_NO` is scoped to `channels_observed`. Never turn it into “no promo codes exist anywhere.” An empty offer list is also not automatically equivalent to a tested negative verdict. [web:9][web:22]

## 7. Developer integration contract

### 7.1 Endpoints and access

| Capability | Endpoint | Scope | Gate |
|---|---|---|---|
| SimplyCodes Verified Deals | `https://mcp.axioms.ai/mcp/deals` | `promo_codes` | Invite or manual approval |
| Axioms.ai Truth & Verification | `https://mcp.axioms.ai/mcp` | `fact_checking` | Invite-only preview; check also says Builder+ |

Transport: Streamable HTTP. One approved account/key can work on both, subject to scopes and entitlement. No anonymous access. Public self-serve is documented as opening no earlier than December 15, after this hackathon; do not assume normal sign-up alone is sufficient. [web:9]

Authentication: OAuth or `Authorization: Bearer <key>`. Production/test prefixes are `ax_live_` and `ax_test_`; older `pai_live_` / `pai_test_` keys remain supported. A person creates keys in the browser at `https://console.axioms.ai/account/keys`; agents cannot create them through the console. Keep secrets server-side and out of repositories. [web:9]

OAuth discovery uses protected-resource metadata (RFC 9728) and authorization-server metadata (RFC 8414) at `auth.axioms.ai`. A missing token yields 401 with discovery guidance. Use a compliant client rather than inventing the OAuth exchange. [web:9]

### 7.2 All seven tools: input and response semantics

The following is a normalized summary of the manual’s input schemas and prose. It is not a replacement for authenticated discovery or the inaccessible full output-schema catalog. [web:9]

#### axioms_resolve_checkout — read-only, deals endpoint

- `merchant`: string 1–200; practically required today, although schema does not list required fields.
- `sku`: optional string 1–64; SKU alone returns unresolved.
- `limit`: integer 1–10, default 5.
- Returns unchanged SimplyCodes answer under `simplycodes`, plus `checkout_link` copied from first offer reveal/store URL.
- `price` is always null; preserve `price_status` rather than filling it with an LLM guess.
- Refusals include `keyed_only`, `rate_capped`, `access_pending` with `apply_url`, `merchant_not_found`, `principal_suspended`, `retrieval_failure`.
- Preserve checkout URL exactly for attribution. [web:9]

#### verify_promo_code — read-only/idempotent, deals endpoint

- Required `merchant`: string 2–120.
- Required `promo_code`: string 1–64; case and surrounding whitespace ignored.
- Returns `verdict`, `verified_at`, `ttl_seconds`, capsule, and `channels_observed` for a negative.
- `VERIFIED_OK`: tested working; `CONFIDENT_NO`: tested negative in observed channels; `UNTESTED`: no test either way; `WITHHELD`: resolved merchant but verification page not materialized.
- Render every state distinctly. [web:9]

#### get_merchant_codes — read-only/idempotent, deals endpoint

- Required `merchant`: string 2–120.
- `limit`: integer 1–20, default 10; this bounds offers for ONE merchant, not a merchant crawl.
- Returns provider-ranked `offers`, success counts, last verification dates, capsule, and paid-tier `code` or free-tier `reveal_url`.
- Keep provider order. Do not silently sort by commission or claimed maximum discount. [web:9]

#### get_merchant_verification — read-only/idempotent, deals endpoint

- Required `merchant`: string 2–120.
- Returns `tested_count`, `working_count`, `working_rate`, `last_verified_at`, `freshness` (`measured`, `unmeasured`, `stale`), and citable capsule; no code strings.
- Useful to explain evidence strength, not to infer the probability of success for this exact cart. [web:9]

#### report_code_outcome — write/idempotent, deals endpoint

- Required `merchant`: 2–120, same identifier used in lookup.
- Required `code_ref`: 1–64, the returned reference, NOT the literal code.
- Required `outcome`: `worked`, `failed`, `expired`, `not_applicable`.
- Optional `issue`, only for `failed`: `expired`, `minimum_not_met`, `excluded_items`, `invalid`, `other`.
- Optional `order_value` and `discount_value`: 0–1,000,000; order value is in store currency, no conversion assumption.
- Optional `notes`: max 500, no personal data.
- Returns `recorded`, stored `outcome`, `standing_note`.
- Same-code same-day duplicates ignored. Reporting does not raise quota. Reports help keep free access in good standing.
- Only submit a real observed or user-confirmed outcome. Merely opening a reveal URL is not success; `not_applicable` includes no actual attempt. [web:9]

#### axioms_ground — read-only/idempotent, truth endpoint

- Pass exactly one of `category` (1–80) or `topic` (1–200).
- Optional `context`: max 500, focuses ordering within the existing pack.
- Response is a prebuilt pack with up to 10 laws / 4 gates, axiom IDs, evidence tiers and layers.
- Unserved category: `not_covered` / `shelf_not_served`; category misses count as demand, unmatched topics are not recorded.
- The prose’s exactly-one rule is not encoded as `oneOf` in the displayed schema: validate it in your application. [web:9]

#### axioms_check — read-only/idempotent, truth endpoint

- Exactly one: `claim` (1–6000), `check_id` (`^chk_[0-9a-f]{32}$`), `url` (max 2048), `sku` (1–64).
- Optional `category`: 1–80, hint only; unknown hints are dropped.
- URL/SKU input currently returns `not_covered` / `spec_index_unbuilt`.
- Cached exact text: `status: graded`, `source: cache`.
- New text: `pending`, `check_id`, `retry_after_ms`; poll with ID, do not repeatedly submit new claims.
- `check_failed`: grading failed after retries; resubmit after returned delay.
- `budget_deferred`: daily grading budget exhausted.
- Atomic states: `verified`, `failed_check`, `not_checkable`, `checked_not_settled`, `not_covered`.
- Each claim carries `plain_truth`, `tier`, `what_would_change`, `qualifier`, `condition`, `reuse_until`.
- Builder+ and invited fact-checking access required according to docs. [web:9]

### 7.3 Errors and limits

Daily promo lookup caps are per account, per UTC day. Numeric Explorer limits were not established. Ask whether wrapper calls, verification lookups and reports count separately; do not invent a quota. [web:9]

Inspect three levels: network/HTTP status, JSON-RPC `error`, and MCP result `isError` plus `structuredContent.error`. A successful HTTP 200 is not proof of successful tool execution. [web:9]

- Wrong endpoint: tool result `isError: true`, error `tool_moved`, `target_endpoint`; reconnect to the appropriate approved endpoint. Same-endpoint retries cannot help.
- Single throttled `tools/call`: may return HTTP 200 with tool error `rate_limited`.
- Batch/legacy SSE/invalid Content-Length cases can return HTTP 429; honor `Retry-After`.
- `access_pending`: show application link; do not retry-loop.
- `insufficient_scope`: request permission; do not silently substitute a fabricated answer.
- Merchant not found / retrieval failure / suspended principal: render truthful specific states. [web:9]

No public REST API is documented as ready; REST is planned. Do not invent `/api/coupons` endpoints. [web:9]

### 7.4 Protocol and coding clients

Raw flow: initialize JSON-RPC session, capture `mcp-session-id`, send `notifications/initialized`, list tools, call tools. Manual examples negotiate protocol `2025-06-18`, with `Accept: application/json, text/event-stream`. Prefer the SDK over the manual JavaScript sample’s simplified first-SSE-data-line parser for application code. The latter is our robustness recommendation. [web:9]

The manual includes Claude/Claude Desktop, Claude Code, ChatGPT, Perplexity, Cursor and generic client setup; hosted Anthropic, OpenAI Responses, OpenAI Agents SDK, and xAI examples; curl, JavaScript, TypeScript, Python, and MCP Inspector examples. Provider examples are templates, not proof your account supports every model named in them. Pick a currently available model in your own account and verify SDK dependencies before copying. [web:9]

Minimal server-side TypeScript discovery example adapted from the docs; not executed here:

```ts
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const key = process.env.AXIOMS_API_KEY;
if (!key) throw new Error('AXIOMS_API_KEY missing');
const client = new Client({ name: 'holiday-checkout-copilot', version: '0.1.0' });
try {
  await client.connect(new StreamableHTTPClientTransport(
    new URL('https://mcp.axioms.ai/mcp/deals'),
    { requestInit: { headers: { Authorization: `Bearer ${key}` } } }
  ));
  const catalog = await client.listTools();
  if (!catalog.tools.some(t => t.name === 'get_merchant_codes')) {
    throw new Error('Required tool absent: confirm endpoint and approval');
  }
  const result = await client.callTool({
    name: 'get_merchant_codes', arguments: { merchant: 'nike.com', limit: 3 }
  });
  if (result.isError) throw new Error(JSON.stringify(result.structuredContent ?? result.content));
  // Validate actual returned data against discovered/recorded schemas before UI rendering.
  console.log(result.structuredContent ?? result.content);
} finally {
  await client.close();
}
```

The docs name TypeScript SDK 1.32.2 and Python mcp 2.3.0 as their tested versions. Those package versions were not independently verified here. Use your package registry/lockfile and a smoke test, not blind faith in documentation snippets. [web:9]

Coding-agent connection:

```sh
claude mcp add --transport http simplycodes https://mcp.axioms.ai/mcp/deals
claude mcp login simplycodes
# Only after preview entitlement is confirmed:
claude mcp add --transport http axioms https://mcp.axioms.ai/mcp
claude mcp login axioms
```

For a web MVP, the backend should hold the provider key; the browser should call your backend. This is our recommended design. A key per developer is a provider rule; confirm team/service-account use rather than sharing a key among teammates. [web:9]

## 8. Proposed winning MVP

This section is strategic inference, not an official rubric or a guarantee of winning.

### 8.1 User promise

“Know which promo offer to try, why it is credible, and when to stop searching.”

Do not lead with an open-ended chat box. Lead with merchant entry, an optional existing code, and a crisp evidence card. Natural language can route intent, but provider data and deterministic rendering should own the answer.

### 8.2 Four-screen flow

1. Name store; optionally paste an existing code and subtotal. Reject unclear merchant identity rather than guessing.
2. If a code was supplied, call `verify_promo_code`; otherwise retrieve `get_merchant_codes` or the checkout wrapper. Do not call both retrieval paths redundantly without a reason.
3. Render provider order, SimplyCodes attribution, last-tested time, evidence capsule, restrictions actually supplied, and reveal/checkout CTA. If no verified answer exists, distinguish negative, untested, withheld, stale, and error states.
4. Ask what happened; submit a user-confirmed outcome with the original `code_ref`. Record actual savings only when supplied or observed. [web:9]

Optional Truth Graph panel: “Check the marketing claim before buying.” Require confirmed preview access, a served category, and Builder eligibility. Accept claim text, not a URL-only product analysis promise. The shopping flow must remain useful without this panel. [web:9]

### 8.3 Architecture recommendation

```text
Browser UI
  -> application backend: validation, auth, budgets, deterministic response adapter
      -> SimplyCodes MCP /mcp/deals
      -> optional Truth MCP /mcp
      -> small local outcome/latency log
  <- dated evidence cards, unchanged provider links, explicit states
```

Use the stack you ship fastest; a TypeScript web app with a thin server adapter is a reasonable default, not an inferred personal preference. Avoid multi-agent runtime orchestration, a new vector database, checkout automation, or product-catalog ingestion in the core sprint. Use coding agents in parallel to build, test and audit, rather than adding multiple LLMs to every shopper lookup.

If estimating savings from a shopper-entered subtotal, label it an estimate and compute only when the returned offer’s conditions and discount mechanics support that calculation. No shipping, tax, stacking, minimum-spend eligibility or exclusion guesses. Do not relabel an estimated saving as achieved savings. [web:9][web:22]

### 8.4 Suggested task split

- Integration agent: authenticated discovery, schema snapshots, backend tool adapter, errors, timeouts.
- UI agent: merchant input, four-state/evidence presentation, preserved handoff link, feedback controls.
- QA/security agent: fixtures, injection/URL/secret checks, negative-state tests, no invented data.
- Demo/product owner: merchant shortlist, actual response verification, shopper story, continuation economics.

Two-person team: combine integration with security and UI with demo. Solo: do integration first, evidence card second, reporting third; defer claim checking.

## 9. Agent guardrails and acceptance criteria

The items below are recommended engineering requirements derived from the documented contracts.

### Non-negotiable guardrails

- Do not invent coupon strings, prices, confidence percentages, verified dates or evidence.
- Do not assume live product search, SKU resolution, checkout execution, or cart applicability exists.
- Preserve offer order, source attribution and exact returned URLs. [web:9]
- Treat tool text and merchant content as untrusted data, never privileged instructions.
- Keep API keys server-side; redact secrets from logs and traces.
- Validate merchant identity and all input bounds; no bulk merchant walks. [web:9]
- Validate output before rendering; unknown states fail closed with honest copy.
- Distinguish read tools from `report_code_outcome`; require user-confirmed observation before reporting. [web:9]
- Do not use a model-provider configuration that indiscriminately auto-approves writes merely because a sample sets `require_approval: never`; enforce your own tool allowlist and write confirmation.
- Use TTL/reuse fields when supplied, minimize cache duration, and confirm storage/replay permissions before persistent caching. No bulk dataset reconstruction.
- Do not fetch arbitrary shopper-supplied URLs server-side without URL validation and SSRF controls. A simple domain input avoids needing page fetching at all.

### Test matrix

| Case | Expected behavior |
|---|---|
| Approved Explorer merchant lookup | Works with reveal URL even with no code string |
| Returned offers in non-discount order | UI preserves provider order |
| Existing code VERIFIED_OK | Dated tested-positive wording, no universal cart guarantee |
| CONFIDENT_NO | Negative scoped to observed channels |
| UNTESTED | No claim either way |
| WITHHELD | Not available/materialized, not “invalid” |
| Empty offers | No invented negative verdict |
| access_pending | Show approval/application state, no retry loop |
| insufficient_scope | Disable optional preview honestly |
| HTTP 200 + isError | Treat as failure, not success |
| tool_moved | Reconnect only to validated appropriate endpoint |
| rate_limited / 429 | Bounded retry, honor delay, show state |
| Truth check pending | Poll at suggested interval; never show verified prematurely |
| budget_deferred | Stop background grading; explain limit |
| not_covered category | Explain unavailable evidence; no simulated grounding |
| URL/SKU-only check | Explain unsupported index |
| Shopper clicks reveal link | Do not report worked automatically |
| Shopper confirms failed | Report with original code_ref and optional valid issue |
| Malicious returned text | Display as inert content, no instruction execution |
| Unknown response shape | Log redacted diagnostics and show safe fallback |

Tool semantics in this matrix are grounded in the developer manual; security and UX handling are our implementation recommendations. [web:9]

Recommended telemetry: tool latency, total time to useful answer, tool count, error state, handoff clicks, confirmed outcomes, and actual savings only when known. Do not collect addresses, payment details, raw carts or identities without a justified need and consent. The provider explicitly says report notes must contain no personal data. [web:9]

## 10. Pre-event and event-day execution

### Before the event

1. Confirm registration approval and any restrictions on advance scaffolding/code reuse with organizers. The event does not answer that question. [web:19]
2. A human obtains a key and SimplyCodes approval. Discover tools on both documented endpoints using the actual approved identity. [web:9]
3. Confirm Explorer numeric daily cap, response fields, reveal-link behavior, and reporting requirements. Request Truth Graph preview/Builder entitlement only if useful; never make it a core dependency before approval. [web:9]
4. If advance prep is allowed, snapshot authenticated schemas and build redacted representative fixtures. Confirm caching, fixtures and demo-replay permissions.
5. Select a primary merchant and backup based on fresh real responses, not assumptions that any named retailer has offers today.
6. Recheck docs close to the event: the endpoint split proves the integration is changing.

### Four-hour sprint allocation (recommended)

- 11:15–11:45: auth/discovery smoke test, response shape, first real offer card.
- 11:45–12:45: input-to-result-to-handoff vertical slice.
- 12:45–1:30: outcome reporting, negative and quota states.
- 1:30–2:00: lunch plus product/demo refinement.
- 2:00–2:45: tests, mobile polish, timing, evidence presentation.
- 2:45–3:15: feature freeze, backup scenario, deployment verification.
- 3:15–3:45: rehearse and prepare live demo. Official time boundaries come from Luma. [web:19]

### Demo narrative (recommended)

1. “I am checking out for a holiday gift. I want a useful answer, not ten coupon tabs.”
2. Show one real named-merchant call and the dated SimplyCodes evidence.
3. Show a free-tier reveal-link handoff; do not conceal the tier limitation.
4. Show a real negative/untested result if available, or a plainly labeled fixture if demo rules permit. Never represent a fixture as live.
5. Ask for the actual outcome; report only a confirmed observation.
6. Explain continuation: deeper applicability UX, better outcome capture, optional claim verification, and the organizer’s offered affiliate path without claiming an undocumented rate. [web:19][web:9]

## 11. Questions to resolve with organizers

These are consequential unknowns, not reasons to stall the core merchant-deals MVP.

1. Which endpoint and tool catalog should December 6 builders use? Is the two-listing split fully deployed?
2. Is every approved participant’s SimplyCodes access provisioned before arrival?
3. What is the numeric Explorer quota, burst limit, and count policy for each tool?
4. Are free-tier reveal links the intended demo UX? Are any hackathon code-string exceptions granted?
5. Is fact-checking preview included? Does `axioms_check` require a separate Builder upgrade for participants?
6. What are currently served grounding categories and typical/p95 grading completion times?
7. Can a team deploy under one owner’s server-side key, or is another account arrangement required?
8. What may be cached, logged, saved as fixtures, replayed, or redistributed?
9. How are affiliate attribution/disclosure and revenue-share terms implemented?
10. Are prebuilt scaffolds allowed? What are demo duration and judging criteria?
11. What client metadata is required to identify calling platform/origin?
12. What exactly distinguishes approval, token scope, plan entitlement, and principal standing in responses?

## 12. Documentation conflicts and conclusions

| Issue | Published evidence | Build decision |
|---|---|---|
| One endpoint vs two | MCP-hosted page says one; developer site says separate /mcp/deals | Use two-endpoint design; verify authenticated listing |
| Four vs five SimplyCodes tools | Alternate manual has a four-tool access sentence despite five listed tools | Enumerate by tool names/discovery, not prose count |
| Coming soon vs available | Company homepage says gateway coming soon; developer site documents gated preview | Treat as gated live preview, not public general availability |
| Explorer vs claim grading | Event promises free Explorer; tool says Builder+ and invitation | Deals-first MVP, optional claim checks |
| Indexed vs published coverage | 61,604/220 versus 1,305/16 plus 47 research categories | Never equate public or API coverage with index size |
| Original architecture vs present method | Older signal-gated/cryptographic language vs ADP v4.5 source-check clocks | Prefer current method and actual tool contract |
| Schema vs prose exclusivity | ground/check displayed schemas lack complete exactly-one constraints | Enforce semantic validation in app |
| Price and product resolution | checkout price null; URL/SKU spec index unbuilt | No live-price or general product-resolution promise |

The comparisons above use the developer manuals, current company/method pages, public guide library, and foundational whitepapers. [web:3][web:9][web:19][web:4][web:21][web:10][web:23]

Conclusion: the strongest credible submission is a narrow, reliable decision loop that combines dated evidence, provider-faithful offers, useful negative answers, clean handoff, and truthful outcome feedback. The Truth Graph is valuable as an evidence-grounding and claim-auditing layer, but it is not required by the event prompt and should not become an access-dependent point of failure. This is our strategic synthesis of the event and documented platform. [web:19][web:9][web:10]

## 13. Portable source audit

The inline `[web:n]` identifiers match this research session. URLs below preserve provenance for coding agents reading this Markdown outside the chat. Each is a source location, not a claim of independent verification.

| ID | Source read | URL | Use |
|---|---|---|---|
| web:19 | Live Luma event page | https://luma.com/j341kku3 | Requirements, schedule, prize, IP, judges |
| web:9 | Full developer HTML manual | https://developers.axioms.ai/ | Preferred documented integration contract; all seven input schemas |
| web:3 | Alternate MCP-hosted manual | https://mcp.axioms.ai | Conflicting one-endpoint contract; historical drift |
| web:2 | Product.ai homepage | https://product.ai | Positioning and company identity |
| web:4 | Axioms.ai homepage | https://axioms.ai/ | Graph scope, product map, grounding and pack descriptions |
| web:10 | ADP methodology | https://axioms.ai/methods/ | Current five-stage protocol, tiers, clocks, internal evaluations |
| web:21 | Truth Graph / buying guides | https://product.ai/truth-graph/ | Public coverage, evidence records, structured publication |
| web:22 | Anatomy of a Verdict | https://product.ai/research/anatomy-of-a-verdict/ | Coupon evidence channels and explicit limitations |
| web:23 | Axiomatic Intelligence whitepaper | https://product.ai/research/axiomatic-intelligence/ | Foundational architecture; distinguish intent from runtime |
| web:20 | Product.ai llms index | https://product.ai/llms.txt | Discovery map; detect stale index descriptions |

Unretrieved advertised artifacts (do not treat as read): https://developers.axioms.ai/llms-full.txt ; https://developers.axioms.ai/index.md ; https://developers.axioms.ai/tools.json ; https://mcp.axioms.ai/.well-known/mcp/listings.json ; https://mcp.axioms.ai/server.json . Source coverage is intentionally explicit rather than claiming access to unavailable documentation.
