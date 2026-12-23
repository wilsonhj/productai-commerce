# Product.ai Commerce plugin for Claude, ChatGPT, Gemini and Grok

**Draft for review · December 21, 2026**

The project owner chose a developer platform, hybrid operation and a plugin for all four chat products. The release scope, access model and interaction below are proposals. No platform listing, vendor agreement or deployment is implied.

## The decision a shopper should be able to make

A shopper asks in any of the four assistants, “Is a new Sony a7 V body from Japan worth importing to the US?” Commerce identifies the two regional versions, checks approved sellers, and explains what could change the decision. If the warranty, language, shipping or duty is unknown, the shopper sees exactly what to check next. A person always decides whether to buy.

A useful answer might read as follows. This is an illustration with no live prices.

> **Sony a7 V · body only · US and Japan**
>
> The Japanese listing describes a domestic model. Confirm menu language and warranty before treating it as equivalent.
>
> **Cost comparison pending** · Shipping and import charges are missing.
>
> **Next step** · Review both dated seller observations and complete the import estimate.

A developer should get the same evidence and reasons through MCP, REST and the TypeScript SDK. The assistant may phrase the answer differently. It must receive an explicit decision status and reasons, with no invented amount for a missing field.

## Approaches

| Approach | Benefit | Cost |
| --- | --- | --- |
| Self-hosted only | Operators control credentials and storage. The existing local workflow stays available. | Each team must supply an HTTPS service to reach cloud assistants. |
| Managed only | One connection and centrally managed updates. | The service operator bears provider costs and handles access and data isolation. |
| **Hybrid, selected** | One portable plugin with a managed endpoint and a self-hosted equivalent. Local developers can also work over stdio. | Both deployments need the same compatibility tests, version rules and evidence semantics. |

Lead with a plugin. Expose the same operations to integrators through a versioned REST API and an SDK. The [existing web application](../../../README.md) remains a place to inspect evidence and compare private quotes.

## How people connect

Use one Streamable HTTP MCP service at the operator’s HTTPS origin under `/mcp`. Each assistant gets its own connection instructions, metadata where required and an end-to-end test. The common experience uses structured tool results plus readable text and source links. An embedded widget is optional. There is no universal installation file.

| Host | First supported path | Acceptance check |
| --- | --- | --- |
| [Claude](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) | Add the remote custom connector to Claude. | Connect from Claude chat, inspect the proposed search and inspect returned sources. |
| [ChatGPT](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) | Connect and test a custom MCP plugin in an eligible workspace. | Verify workspace permissions, sign-in and the answer on ChatGPT web. |
| [Gemini](https://support.google.com/gemini/answer/17209137?hl=en) | Link a custom Connected App on Gemini web with an eligible account. | Test account eligibility, registration, tool discovery and a completed comparison. |
| [Grok](https://docs.grok.com/grok/connectors) | Add the publicly reachable service as a custom MCP connector. | Exercise authentication, discovery and follow-up tool calls in Grok chat. |

First distribution is a private pilot for Product.ai developers. Document the current account and region requirements for each host at test time. Directory submission is a later decision. A CLI test does not establish chat compatibility. Where a host lacks a required authorization capability, mark that combination blocked until resolved. A blocked combination can enter the private pilot with a visible limitation. Claim four-assistant hybrid support only after all eight combinations pass.

## Shared operations

Use narrow inputs with one versioned schema and shared domain functions behind both transports. All names below are proposed. A typed SDK should accept a base URL and a credential provider, return the same result objects and surface typed errors. No vendor credentials in SDK calls.

| MCP tool | REST under `/v1` | TypeScript method | Behavior |
| --- | --- | --- | --- |
| `commerce_preview` | `POST /previews` | `preview` | Validate one product configuration, condition, market and requested sources. Return the outbound fields, maximum lookups per source, availability and a short-lived review link. No provider traffic. |
| `commerce_research` | `POST /research` | `research` | Retrieve the authorized run by preview ID. Return its state, evidence and failures per source. No additional spend on retries. |
| `commerce_compare` | `POST /comparisons` | `compare` | Compare two or three options side by side. Accept the caller’s complete and partial runs. Distinguish competing configurations from offers for the exact same item. For an import estimate, choose exactly two seller observations. |
| `commerce_brief` | `POST /briefs` | `brief` | Summarize a comparison, exclusions, sources and the most important unknown. Direct the shopper to review. No checkout action. |

For Japan versus the US, preview each market separately. Accept a part number per market. Never assume that two versions with similar names are interchangeable. Pin the shopper’s first selection as the baseline unless they change it. An exact listing with an unknown price can still supply stock evidence. A finished run returns a run ID, stable option IDs and a per-source status. A comparison consumes those pairs of IDs and returns a comparison ID for the brief. A missing source blocks only conclusions that require it. A pending run cannot be compared. If no source yields useful evidence, report unavailability. Never substitute a US search for another market.

**Consent.** A preview binds the proposed inputs, sources and maximum usage to an account, client and scope. Opening a signed-in review page spends nothing. Only a deliberate confirmation there starts the approved run. The assistant cannot approve itself. Apply the existing [two-minute preview lifetime and single-use rule](../../../src/approvals.ts) in a shared store for HTTPS requests. Once started, the run remains retrievable independently of the consumed preview. Field changes invalidate the preview. Concurrent confirmations must start at most one execution. A link alone grants no access. The SDK presents the same link. In a text-only client the shopper returns to chat and asks for the result.

**Limits.** Authorize at most one Perplexity search, one GET per named approved seller page, one chosen Axioms operation (category guidance, claim or follow-up), one store lookup where available and one ECB request per preview. List any optional merchant verification as its own call. Distinguish these operations from session negotiation, bounded capability discovery and cleanup. Reuse can reduce traffic. Show the remaining allowance only if known. Enforce each maximum, stop on a limit, and require fresh consent for a new provider, a retry or a pending claim follow-up.

**Results.** Distinguish awaiting approval, running, partial, complete, cancelled, expired and unavailable. Distinguish provider refusal and rate limits from no matching listings. A client reading status never triggers a new search. Return a structured source, observation time, match status, price and currency, stock, condition, limitations and next check for each option. Separate listed, estimated and confirmed amounts. Keep a human-readable summary alongside the fields.

## Evidence and Product.ai fit

- Reuse [discovery](../../../src/discovery.ts) and [seller selection](../../../src/discovery-sellers.ts). Perplexity is the primary search provider. Search results are leads. Actual price and inventory need dated matching retailer evidence. Limit direct requests to reviewed destinations. An unsupported item can still have leads.
- Use the [Axioms client](../../../src/engine/truth.ts) for supported category guidance and atomic product claims. A verified claim says nothing about current inventory. An unsupported category stays unsupported. Keep provider status, source and check time with each result.
- Keep the [SimplyCodes integration](../../../src/deals/live.ts) in the existing local app. For the pilot, enable merchant checks only on a host with confirmed permission to display them. Disable promotions on Gemini under the [Connected Apps rules](https://developers.google.com/connected-apps/connected-apps-policy). Do not serve ads or embed third-party checkout in [ChatGPT](https://developers.openai.com/plugins/plugin-guidelines). Use static schemas, declare each host’s capabilities and reject unsupported requests before spend. Never proxy arbitrary tools.
- When store checks are available, require an explicit choice of one merchant. Preserve SimplyCodes attribution, dates, serving order, commission disclosure and permitted reveal links. Keep the result separate from seller rankings. A store offer alone never reduces a total.
- Reuse the [decision engine](../../../src/engine/case.ts), [stock rules](../../../src/shortlist/stock.ts) and [landed-cost arithmetic](../../../src/reader/landed-costs.js). Use the shared [currency conversion](../../../src/reader/cross-border.js) with dated ECB rates or a clearly labelled manual rate. Use the repository’s integer hundredths convention, whole yen for JPY and the shopper’s chosen home currency. Include the conversion date, all missing costs and each explicit fee. Omit a numeric difference until all inputs are supplied or explicitly zero. Shopper-supplied fees and a reference rate produce estimates only. No remote pilot result can claim a confirmed saving. The existing local workflow requires two complete, eligible and confirmed totals before stating a saving. A sellout, expired stock or changed price withdraws the affected recommendation. Never rank unlike configurations as if they were the same SKU.
- Keep [Product.ai’s independent guide model](https://product.ai/how-our-guides-work/). Let shoppers choose a guide’s criteria when describing the model and variant. Keep seller checks in the separate comparison experience. Show the source, date and relevant trade-off with each conclusion. Use existing typography, plain language and approved real product photos. A name and specifications suffice when no licensed photo matches. No sponsored rankings or affiliate links in guides.

## Deployment boundaries

**Self-hosted.** Keep the [local purchase-case server](../../../src/engine/stdio.ts), existing skill and local-only routes intact. The team runs the new HTTPS service separately to connect cloud assistants. Local stdio remains useful for Codex and Claude Code. Private written quotes, saved cases, local files and feedback tools stay outside the remote tool list. Self-hosting still sends the selected inputs and results through the chosen assistant.

**Managed.** Operate the same service with tenant isolation, centralized updates and per-account usage controls. Use the same account model on a self-hosted HTTPS deployment, with the operator configuring the identity provider. The pilot uses invited developers’ individual accounts. Use OAuth for HTTPS clients, short-lived scoped access, revocation and separate provider authorization. Bind previews, results, review sessions and any caches to the organization, user and authorized client. Accept only Commerce access tokens on the Commerce API. Never pass those tokens to upstream services.

**Provider access.** Each pilot developer links their own eligible Axioms account through separate upstream OAuth and configures their own Perplexity credential in protected settings outside chat. A self-hosted single-operator installation may use its own server-side environment. Verify each provider permits the deployment and required scopes. Follow the [Axioms developer terms](https://developers.axioms.ai/) and [provider access rules](../../provider-access.md). Never pool personal keys. If linking or authorization is unavailable, disable that provider visibly. The remaining checks can run independently. Never silently substitute demo data.

**Privacy.** Use the existing structured product fields. Reject raw conversation text, arbitrary URLs, postal details, private quotes and payment data. Do not forward private fields to providers. Keep provider tokens server-side, encrypted and revocable. Keep opaque run IDs and normalized evidence isolated and short-lived. Start with a 30-minute workspace for comparisons. Enforce expiry and purge on disconnect. Record aggregate latency, counts and error classes only. No prompt, URL query, token, code or raw provider payload in telemetry. Explain that host chat history follows each host’s controls.

## What proves this works

1. Offline contract tests replay the same scenarios across MCP, REST and SDK on both deployment profiles. The structured fields, eligibility, timestamps and missing-cost reasons agree. Cover cancellation, duplicate confirmation, timeouts, tenant isolation, revocation and expiry.
2. A supervised pilot connects each of the four real chat clients to both deployments. Record account eligibility, date, host, transport and pass or blocker for each combination. A host must show a usable source, accurately convey missing evidence and handle a cancelled preview without spending a call.
3. Exercise the Sony regional comparison, Nord Electro 7 HP US/UK/Germany availability, and MacBook Pro memory and condition matching. Run an unsupported-category example. Reject stale quotes, ambiguous listings and accidental US fallback. No orders, feedback writes or payment actions.
4. Ship developer setup instructions, a sample connection and troubleshooting guide for each host, an OpenAPI description and a working SDK example. Measure time to first completed comparison, source coverage and repeat use without collecting shopper identities.

**Outside this release** are automatic purchases, background alerts, paid subscriptions, public marketplace publication and changes to Axioms internals. The builder can select hosting, storage, SDK generation and packaging after the design is approved. Publishing reusable packages requires a separate license and branding decision.
