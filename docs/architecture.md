# Architecture

[Try the fixture API](tour.md#check-the-api-locally)

The publisher card serves a sourced recommendation, a store-savings check and a buying-options worksheet. One Node process serves HTML and browser scripts, applies the access profile and handles provider calls. Node 24 runs the TypeScript directly, and server state lives in memory until restart.

Read the [API reference](api.md) for routes and responses, the [configuration guide](configuration.md) for settings, the [deployment guide](deployment.md) for setup and the [product rules](product-rules.md) for shopper-facing guarantees.

The [private Commerce plugin](plugin/README.md) runs as a separate HTTPS service with PostgreSQL state. See the [plugin module map](#private-commerce-service) for its request and consent boundaries. The publisher card's access profiles and in-memory limits apply only to the web application.

## Shopper flows

Opening a page serves HTML and browser assets without contacting any provider. The [product shortlist](#local-configuration-comparison) compares configurations and written seller quotes. **Check store savings** sends the card ID to the server, which resolves the merchant and returns a store-level answer. **Compare buying options** opens a worksheet that calculates totals entirely in the browser.

```mermaid
flowchart LR
    list["Shortlist"] --> quotes["POST /api/shortlist/quotes"]
    list -->|"Local live"| plan["Preview seller requests"]
    plan -->|"Approve once"| sellers["POST /api/shortlist/check"]
    card["Recommendation"]
    card -->|"Check store savings"| check["POST /api/offers/check"]
    check --> adapter["Deals adapter"]
    adapter --> fixture["Example answer"]
    adapter --> live["SimplyCodes over MCP"]
    card -->|"Check product claim on local live"| claim["POST /api/claims/check"]
    claim --> truth["Axioms claim check"]
    card -->|"Compare sellers on local live"| list
    card -->|"Compare buying options"| compare["GET /cards/:id/compare"]
    compare -->|"Local live, on request"| stock["POST /api/retailers/check"]
    stock --> pages["Fixed product URLs and SKUs"]
    compare --> worksheet["Browser quote ranking"]
    compare -->|"Local research only"| research["POST /api/comparison"]
    research --> sample["Example listings"]
    research --> search["Perplexity Search or selected Serper search"]
    research -->|"Live, with listings"| advisor["Optional Claude shortlist"]
```

| Follow the flow | Source |
|---|---|
| Serve the recommendation and worksheet through shared route and access handling | [HTTP app](../src/app.ts), [page templates](../src/reader/page.ts) |
| Check savings using the fixture adapter or the live adapter, with answer reuse when enabled | [Server wiring](../src/server.ts), [cache](../src/deals/cache.ts), [live MCP adapter](../src/deals/live.ts) |
| Rank confirmed checkout quotes for the selected coverage | [Worksheet script](../src/reader/compare.js), [comparison tests](../test/compare.test.ts) |

The [local npm launcher](configuration.md#local-credentials) enables live features from the configured keys. Use `npm run demo` for offline **Example data**. Direct launches of `node src/server.ts` default to `DEALS_MODE=fixture`. The [access profile](#access-profiles) controls who can open the pages and call their routes.

## Module map

The [catalog](../src/cards.ts) supplies aliases for [model matching](../src/models.ts) and search domains for [comparison](../src/comparison.ts). The [snapshot reader](../src/retailer-snapshots.ts) checks both metadata formats against the same model rules before reporting a seller’s price or stock.

| File | Responsibility | Depends on |
|---|---|---|
| [`../src/local.ts`](../src/local.ts) | Selects live features for local npm commands or starts the explicit offline demo. | [`local-settings.ts`](../src/local-settings.ts), `server.ts` |
| [`../src/server.ts`](../src/server.ts) | Entry point. Reads environment variables, refuses bad settings, builds the adapter chain, picks the listen address, starts the server, closes it on `SIGINT` or `SIGTERM`. | `app.ts`, `pilot.ts`, `metrics.ts`, `deals/cache.ts`, `deals/fixture.ts`, `deals/live.ts`, `engine/truth.ts`, `comparison-settings.ts` |
| [`../src/app.ts`](../src/app.ts) | `createApp` handles HTTP checks, the access gate, routing, body parsing, API POST handlers, error mapping and logging. Also renders the access and passphrase pages. | `node:http`, `node:crypto`, `node:fs`, `cards.ts`, `contract.ts`, `feedback.ts`, `metrics.ts`, `claims.ts`, `retailer-snapshots.ts`, `reader/page.ts`, `reader/shortlist.ts`. Reads the browser assets once at load. |
| [`../src/contract.ts`](../src/contract.ts) | Shared types (`Card`, `Offer`, `Deal`, `Lookup`, `ProviderLookup`, `Deals`, `Outcome`, `SourceMode`) and the `DealsError` class. | Nothing |
| [`../src/cards.ts`](../src/cards.ts) | Owns product IDs, claims, model aliases, variants, search domains and seller targets. Projects the six public cards from that catalog. | `model-families.ts`, `contract.ts` (types) |
| [`../src/feedback.ts`](../src/feedback.ts) | `Feedback`: issues feedback tokens, binds them to a reader session, and makes sure each token leads to at most one provider write. | `node:crypto`, `contract.ts` |
| [`../src/metrics.ts`](../src/metrics.ts) | `Metrics`: counts per card and event. Exports the list of click event names. | Nothing |
| [Product discovery](../src/discovery.ts) | Validates one product, previews the exact search and returns unranked leads for [tab comparison](../src/reader/discovery.js). | [Approvals](../src/approvals.ts), [case offer sources](../src/engine/offers.ts), [personal detail checks](../src/engine/privacy.ts) |
| [Product numbers](../src/product-numbers.ts) | Lists the evidence that a five-digit number is a product number rather than a postal code, for local discovery and the plugin. Each use skips only the five-digit check. | None |
| [Live catalog](../src/shortlist/catalog.ts) | Defines the six models, their conditions and comparison groups. | [Product cards](../src/cards.ts) |
| [Check sellers](../src/reader/shortlist-live.js) | Previews one selection, cancels obsolete approvals and ages each source independently. | [Research API](api.md#shortlist-research) |
| [Request planner](../src/shortlist/checks.ts) | Binds the approved fields to one reader, enforces budgets and times out each operation. | [Reviewed targets](../src/shortlist/check-targets.ts), [product checks](../src/claims.ts) |
| [Stock history](../src/shortlist/stock.ts) | Holds matching delivery quotes while approved checks run and records verified sellouts per reader, product and seller. | [Approved seller pages](../src/shortlist/check-targets.ts), [catalog observations](../src/retailer-snapshots.ts), [quote assessment](../src/shortlist/quotes.ts) |
| [`../src/shortlist/quotes.ts`](../src/shortlist/quotes.ts) | Resolves the case for each configuration, checks dated shopper evidence and converts amounts. | `engine/case.ts`, `engine/brief.ts`, `engine/schema.ts`, `shortlist/examples.js` |
| [`../src/reader/shortlist-quotes.js`](../src/reader/shortlist-quotes.js) | Edits quotes in tab memory, resets confirmations and shows the printable brief. | [Quote API](api.md#post-apishortlistquotes), [styles](../src/reader/shortlist-quotes.css) |
| [`../src/shortlist/model.js`](../src/shortlist/model.js) | Validates configurations, units and evidence. Maintains the baseline and derives feature differences and requirement fit. | None |
| [`../src/shortlist/link.js`](../src/shortlist/link.js) | Writes and reads the public query for a guide's model or a shared comparison. Accepts only the page's own IDs and choices, and reports anything missing. | None |
| [`../src/shortlist/examples.js`](../src/shortlist/examples.js) | Creates independent, labelled [shortlist examples](shortlist.md) for a cinema rig and an AI development laptop. | `shortlist/model.js` |
| [`../src/pilot.ts`](../src/pilot.ts) | `pilotSettings`: validates the pilot environment variables and builds the pilot options and the request budget. | `deals/budget.ts`, types from `app.ts` and `contract.ts` |
| [`../src/deals/fixture.ts`](../src/deals/fixture.ts) | The fixture adapter. Returns one fixed example answer. Its `report` always throws. | `contract.ts` (types) |
| [`../src/deals/live.ts`](../src/deals/live.ts) | The live adapter. An MCP client over Streamable HTTP: one shared session, a deadline per call, HTTP status mapping, budget counting. | `node:async_hooks`, `@modelcontextprotocol/sdk`, `contract.ts`, `deals/result.ts`, `deals/budget.ts` (type) |
| [`../src/deals/result.ts`](../src/deals/result.ts) | Decodes and validates provider results. Maps the checkout envelope to a lookup, maps refusals to errors, validates link destinations, projects links per card, verifies report receipts. | `contract.ts`, SDK types only |
| [`../src/deals/cache.ts`](../src/deals/cache.ts) | `cachedDeals`: wraps an adapter. Reuses the last answer per store, shares in-flight calls, stamps `checkedAt`, marks `reused`. | `deals/result.ts`, `contract.ts` (types) |
| [`../src/deals/budget.ts`](../src/deals/budget.ts) | `PilotBudget`: counts outbound provider requests and feedback reports against fixed limits. | `contract.ts` |
| [`../src/reader/shortlist.ts`](../src/reader/shortlist.ts) | Renders the fixture and live comparison pages served by `app.ts`. | [Shortlist styles](../src/reader/shortlist.css), `reader/style.css`, `reader/shortlist.js` |
| [`../src/reader/shortlist.js`](../src/reader/shortlist.js) | Keeps the selections in tab memory. Shows evidence and a baseline comparison for the visible configurations. | `shortlist/model.js`, `shortlist/link.js`, `shortlist/examples.js`, browser APIs |
| [`../src/reader/page.ts`](../src/reader/page.ts) | Server-side HTML for the card page, the card index and the buying-options worksheet. | `reader/client.js` (`escapeHtml`), `contract.ts` (types) |
| [`../src/reader/client.js`](../src/reader/client.js) | The browser script. Runs the savings and claim checks, renders the answers, sends feedback and click events. Also imported by the server and the tests for `escapeHtml` and the render functions. It touches the DOM only when `document` exists. | Browser APIs only |
| [`../src/reader/stock.js`](../src/reader/stock.js) | Keeps the most recent known availability for each product URL. A tie favors sold out. | None |
| [`../src/reader/compare.js`](../src/reader/compare.js) | Reads worksheet inputs, ranks eligible quotes in integer cents, shows missing evidence and records retailer-link clicks. | `reader/client.js` (`onFollow`, `sendClick`), `reader/stock.js` |
| [Product photos](../src/reader/photos.ts) | Selects local WebP photos by reviewed model ID and name at startup. The catalog, product page, worksheet and live shortlist share the same files. Photos and the font use [private revalidation](api.md#static-assets) after the access gate. | [Photo sources and rules](product-rules.md#product-photos), [page templates](../src/reader/page.ts) |
| [`../src/reader/style.css`](../src/reader/style.css) | The stylesheet for the card, index and worksheet, with light and dark themes. | Nothing |
| [`../src/claims.ts`](../src/claims.ts) | Limits claim checks, holds pending IDs by card and returns only findings and status. | `engine/truth.ts`, `contract.ts` |
| [`../src/engine/truth.ts`](../src/engine/truth.ts) | Opens a separate Axioms MCP session and validates `axioms_check` answers. | MCP SDK, `deals/result.ts` |
| [`../src/price-context.ts`](../src/price-context.ts) | Checks table structure, currency codes, split amounts and purchase requirements clause by clause. | None |
| [`../src/condition-labels.ts`](../src/condition-labels.ts) | Reads stated conditions on titles, paths and snippets, including German units, prior use and negation. | None |
| [`../src/engine/web-amounts.ts`](../src/engine/web-amounts.ts) | Reads complete price tokens in the requested currency. | `condition-labels.ts`, `price-context.ts` |
| [`../src/item-labels.ts`](../src/item-labels.ts) | Reads titles that sell something other than the item: its empty box, a unit for parts, a manual, a plan or an accessory. | `price-context.ts` |
| [`../src/listing.ts`](../src/listing.ts) | Interprets condition, model, sale terms and price conflicts for browser research and case searches. | `condition-labels.ts`, `item-labels.ts`, `models.ts`, `price-context.ts`, types from `engine/case.ts` |
| [`../src/engine/offers.ts`](../src/engine/offers.ts) | Finds seller leads, matches part numbers and parses prices in the case currency. | `cards.ts`, `item-labels.ts`, `listing.ts`, `models.ts`, `price-context.ts`, `engine/web-amounts.ts`, types from `case.ts` |
| [`../src/models.ts`](../src/models.ts) | Selects the product category and seller sites, separates camera bodies from kits and checks the HP variant. Flags rental, lease and grey-market descriptions (`saleIssue`). | `cards.ts`, `condition-labels.ts`, `item-labels.ts`, `model-families.ts` |
| [`../src/retailer-snapshots.ts`](../src/retailer-snapshots.ts) | Selects approved storefronts, checks exact product pages and dates each observation using HTTP cache metadata. | `retailer-terms.ts`, `node:util`, `cards.ts`, `models.ts`, types from `contract.ts` |
| [Cross-border comparison](../src/reader/cross-border.js) | Compares selected in-stock prices or manual amounts in the first currency. An explicit request reads the [ECB table](../src/reference-rates.ts). | [Rate contract](api.md#reference-rates), [offer retirement](../src/reader/discovery-stock.js) |
| [Landed costs](../src/reader/landed-costs.js) | Estimates totals for one selected price pair using explicit local inputs. Retires totals with the underlying comparison. | [Cost assumptions](merchant-inventory.md#estimate-landed-costs), [regressions](../test/landed-costs.test.ts) |
| [Discovery seller checks](../src/discovery-sellers.ts) | Binds previewed reads to the same item, matches [Japanese domestic units](../src/japan-camera.ts) separately and [retires stale evidence](../src/reader/discovery-stock.js). | [Local inventory contract](merchant-inventory.md), [file reader](../src/merchant-inventory.ts) |
| [Direct merchant feeds](../src/merchant-feeds.ts) | Matches complete requests to reviewed domestic SKUs, including exact products without a publisher card. Preview and execution share the same selection. | `cards.ts`, `retailer-snapshots.ts` |
| [Seller terms](../src/retailer-terms.ts) | Checks seller identity, restrictions and expiry, including referenced shipping terms. | `engine/schema.ts`, `price-context.ts` |
| [`../src/perplexity.ts`](../src/perplexity.ts) | Identifies standalone product pages and unambiguous price fields in Perplexity snippets. | `cards.ts`, `price-context.ts` |
| [`../src/comparison-search.ts`](../src/comparison-search.ts) | Resolves requested models and storefronts before outbound searches. | `cards.ts`, `models.ts`, types from `contract.ts` |
| [`../src/research-retailers.ts`](../src/research-retailers.ts) | Combines separate search and catalog results for the requested markets. | `comparison.ts`, `comparison-search.ts`, `models.ts`, types from `retailer-snapshots.ts` and `contract.ts` |
| [`../src/engine/catalog-observations.ts`](../src/engine/catalog-observations.ts) | Limits optional case reads to exact catalog matches and domestic storefronts. | `merchant-feeds.ts`, types from `case.ts` and `retailer-snapshots.ts` |
| [`../src/comparison-settings.ts`](../src/comparison-settings.ts) | Enables research on a local listener and checks that its data mode matches the deals mode. | `comparison.ts`, `comparison-ai.ts`, `retailer-snapshots.ts`, types from `app.ts` and `contract.ts` |
| [`../src/comparison.ts`](../src/comparison.ts) | The search adapter. Filters listings and maps retailer evidence. | `node:crypto`, `cards.ts`, `comparison-search.ts`, `listing.ts`, `models.ts`, `perplexity.ts`, `contract.ts` (types) |
| [`../src/comparison-ai.ts`](../src/comparison-ai.ts) | The advisor. Asks the local Claude CLI to shortlist listings, then validates the IDs and reason labels. Shares the worksheet’s stock holds. | `reader/stock.js`, `node:child_process`, `node:fs/promises`, `node:os`, `node:path`, types from `comparison.ts` and `contract.ts` |
| [`../src/engine/case.ts`](../src/engine/case.ts) | The purchase-case library. Validates and ranks structured cases; the local case pages use it, the browser worksheet does not. See [Purchase cases](#purchase-cases). | `contract.ts` (types), `sellerHost` from `policy.ts`, `schema.ts` |
| [`../src/case-settings.ts`](../src/case-settings.ts) | `caseSettings`: reads `CASES_DIR` and refuses it outside the local profile. | `node:fs`, `node:path` |
| [`../src/cases.ts`](../src/cases.ts) | `caseStore`: lists, reads and writes purchase-case files in that directory, by plain file name only (`isCaseId`). A write publishes one whole file by renaming its own temporary file, and writes of one case run in order. It refuses to replace a copy another session saved unless told to. An operating-system lock on `.cases.lock`, taken through SQLite, holds that across processes and is freed if one crashes. `case_save` writes through it and `case_load` reads and lists through it. | `node:fs`, `node:sqlite`, `engine/load.ts` |
| [`../src/reader/case.ts`](../src/reader/case.ts) | Server-side HTML for the case list, a case page and the printable price-match sheet. `renderCaseRequest` maps a `/cases` path to its page, so `app.ts` only hands the path over. It makes no outside call. | `cases.ts`, `engine/case.ts`, `engine/brief.ts`, `engine/postal.ts`, `reader/client.js` (`escapeHtml`) |
| [`../src/engine/brief.ts`](../src/engine/brief.ts) | Assembles the checkout brief from the assessment and supplies the price-match facts and sources for the case page. | `engine/case.ts`, `engine/policy.ts`, `engine/withhold.ts` |
| [`../src/engine/postal.ts`](../src/engine/postal.ts) | How a postal code is found in text: its letters and digits, the three-character minimum, and which neighbouring characters make a match part of a longer token. The case server refuses text holding it; the case pages withhold it. | None |
| [`../src/engine/withhold.ts`](../src/engine/withhold.ts) | `withheldCase`: the copy of a case shown to a person or an assistant, with every free-text field that repeats the postal code replaced by a notice. The case pages use it. `sharedCase` adds domains, store records and source addresses, for what `case_load` and the checkout brief give an assistant. | `engine/postal.ts` |

The runtime dependencies are `@modelcontextprotocol/sdk` for MCP and `tldts` for comparing sellers’ registrable domains with an offline copy of the Public Suffix List.

### Private Commerce service

The [startup adapter](../src/plugin/start.ts) accepts requests from one trusted TLS proxy. The [service](../src/plugin/service.ts) composes the same modules in managed and self-hosted installations. Only replicas of one deployment share a database, issuer configuration and Vault mount.

| Shopper action | Request path and owner | State and boundary |
|---|---|---|
| Preview | [MCP](../src/plugin/mcp.ts) or [REST](../src/plugin/rest.ts) → [identity](../src/plugin/identity.ts) → [runs](../src/plugin/runs.ts) | Introspect the token and validate the [contract](../src/plugin/contract.ts). Bind fields, sources, permissions, policy and provider revisions to the account and client. |
| Review or cancel | [Browser sessions](../src/plugin/sessions.ts) → [review](../src/plugin/review.ts) | Sign in through the issuer. Only a session-bound same-origin form can approve or cancel. No API can approve. |
| Start a check | [Store](../src/plugin/store.ts) → [allowance](../src/plugin/allowance.ts) → [market](../src/plugin/market.ts) or [claims](../src/plugin/claims.ts) | One replica wins activation. Reserve each operation and debit its provider budget atomically before dispatch. A crash may consume a reservation. Never resend it. |
| Read and compare | [Decision](../src/plugin/decision.ts) and [costs](../src/plugin/costs.ts) | Use normalized evidence in the same workspace. Save comparison inputs. Recompute the brief so a newer sellout can withdraw an estimate. |
| Disconnect | [Links](../src/plugin/links.ts) → [Vault](../src/plugin/vault.ts) and PostgreSQL | Revoke the grant, purge evidence and queue deletion of linked credentials. [Retention and allowances](provider-access.md#private-commerce-plugin) have separate lifetimes. |

## Request lifecycle

### Local product claim checks

On loopback with `DEALS_MODE=live` and `AXIOMS_API_KEY`, **Check product claim** posts only the card ID to [`/api/claims/check`](api.md#post-apiclaimscheck). The first click sends the displayed catalog claim, followed by the card’s manufacturer link, to `axioms_check`. The server keeps a pending ID per card and accepts a follow-up only after the wait. It never polls automatically. The adapter bounds the requested wait to 1–120 seconds, defaulting to three. A provider rate limit pauses all claims until the stated reset or for 30 seconds by default.

Only one claim call runs at once. The ten attempts per start include follow-ups. Results preserve each statement’s grade, conditions and reuse deadline. They have no effect on store offers or worksheet totals.

### Local buying-options research

The [comparison route](api.md#post-apicomparison) resolves the product from the server catalog. Fixture mode stays offline. Live research uses Perplexity Search by default or Serper when selected. One action makes up to three search requests. [Search targets](../src/comparison-search.ts) prioritize named cameras or requested Nord markets. The policy query runs only if a request remains. [Direct checks](../src/research-retailers.ts) can also read up to six fixed retailer pages, once per catalog URL, separately from search. Market selection happens before retailer requests. The worksheet and advisor use the same stock tracker to withhold sold-out offers from recommendations. Only the policy query includes the optional ZIP.

The browser and purchase-case adapters validate the links and parse the prices allowed for their market. Both then call [`interpretListing`](../src/listing.ts) before counting sellers. A title supplies the condition. A conflicting snippet can withhold a price but cannot establish condition or identity. The browser can compare alternative camera bodies. A case search follows one item, so it omits those alternatives. For products without catalog model rules, case search retains its part-number checks and the browser uses its category filter.

A relevant Perplexity product page can supply a link without a price. Priced listings need one clear amount in the expected currency. The optional advisor considers only USD search listings. It receives the prompt, a shortlist and at most 27 evidence statuses. Invalid advisor output leaves the research intact.

Research is local only, with one live action at a time and 20 per start. The server logs neither inputs nor provider payloads. The worksheet computes shopper-entered totals in the browser. [Comparison validation guide](comparison-validation.md)

```mermaid
sequenceDiagram
    participant B as Browser
    participant C as Commerce
    participant S as Selected search provider
    participant A as Claude advisor
    B->>C: POST /api/comparison
    C->>C: Check card, prompt and optional ZIP
    alt Local fixture
        C->>C: Filter example listings
    else Local live research
        C->>C: Check concurrency and allowance
        C->>S: Product and category queries
        S-->>C: Search snippets or Shopping listings
        C->>C: Filter by price, condition and relevance
        opt Retailer scope available
            C->>S: Search scoped retailer pages
            S-->>C: Policy and listing snippets
        end
        C->>C: Match evidence to eligible listings
        opt Advisor enabled and listings available
            C->>A: Priorities, options and evidence status
            A-->>C: Candidate IDs and reason labels
            C->>C: Keep only validated picks
        end
    end
    C-->>B: Listings, evidence, notice and optional picks
```

### The pipeline

Every request passes the same checks in the same order. The order below is the order in `createApp` in [`../src/app.ts`](../src/app.ts).

| Step | Check | Applies to | Result when it stops the request |
|---|---|---|---|
| 1 | **Host.** The `Host` header must be the allowed host for the profile. | All requests | `403` JSON `invalid_request`. This response is sent before step 2, so it carries no security headers. |
| 2 | **Response headers.** Sets `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`. Adds `Strict-Transport-Security: max-age=31536000` in the hosted and pilot profiles. | All requests that pass step 1 | Does not stop a request. |
| 3 | **Method.** In a pilot, a `GET` or `HEAD` to `/pilot/access` returns `303` to `/` with `Cache-Control: no-store`. The API POST routes, and `/pilot/access` in a pilot, otherwise accept only `POST`. Every other path accepts only `GET` and `HEAD`. | All | `405` with an `Allow` header. JSON `invalid_request` for a POST route, the text `Method not allowed` otherwise. |
| 4 | **Health.** `/health` answers here. | `/health` | `200 {"status":"ok"}`. Never gated. |
| 5 | **Pilot entry.** `POST /pilot/access` is handled here. A correct passphrase from a browser that already holds a valid grant keeps that grant and uses no place under `PILOT_GRANT_LIMIT`. | Pilot only | See [API: `POST /pilot/access`](api.md#post-pilotaccess). |
| 6 | **Pilot metrics.** `/api/metrics` needs the operator bearer. | Pilot only | `401` JSON `access`, or `200` with the counts. |
| 7 | **Gate.** First the access link exchange (hosted only), then the grant cookie check. | Hosted and pilot | `303` with a new grant, or `401`. See [Access profiles](#access-profiles). |
| 8 | **Metrics.** `/api/metrics` answers here. | Local, hosted, fixture preview | `200` with the counts. |
| 9 | **Page or asset.** A card, index or worksheet page sets the reader cookie if the request has none, then returns HTML. `/style.css`, `/client.js`, `/stock.js` and `/compare.js` return the requested asset. | `GET`, `HEAD` | `200`, or `404` with the text `Not found`. |
| 10 | **Origin.** The `Origin` header must equal the expected origin exactly. A missing header fails. | `POST` | `403` JSON `invalid_request`. |
| 10.1 | **Shortlist.** Check profile and the live reader cookie before parsing. Quote snapshots allow 32 KiB. Preview, check and cancel allow 4096 bytes each. | `POST /api/shortlist/*` | [Quote response](api.md#post-apishortlistquotes) or [research response](api.md#shortlist-research) |
| 10a | **Claim.** Check availability, read the card ID and call `checkClaim`. | `POST /api/claims/check` | `404` if disabled, otherwise the [claim response](api.md#post-apiclaimscheck). |
| 10b | **Retailer pages.** Require local live mode and a supported card. | `POST /api/retailers/check` | [Retailer response and limits](api.md#post-apiretailerscheck) |
| 10c | **Research.** Disabled research exits before the pilot write limit and body parsing. Enabled local research reads JSON and calls `researchOptions`. | `POST /api/comparison` | `404` if disabled, otherwise the [research response](api.md#post-apicomparison). |
| 11 | **Write limit.** At most 30 accepted POSTs per grant in any 60 seconds, across offer checks, outcomes and events. | Pilot only | `429` JSON `too_many_requests` with `Retry-After`. |
| 12 | **Body.** `Content-Type` must be `application/json`. The body must be at most 4096 bytes and parse as a JSON object. | Remaining `POST` routes | `415`, `413` or `400` JSON `invalid_request`. |
| 13 | **Handler.** `checkOffers`, `recordOutcome` or `countClick`. Each first checks that the object has exactly the expected keys and types. | `POST` | `400` or `404` JSON `invalid_request`, or the handler's own response. |
| 14 | **Error mapping.** Anything thrown is mapped to a fixed code. | All | `InputError` becomes `invalid_request` with its status. `DealsError` becomes its own code and status, with `Retry-After` when it carries a delay. Anything else becomes `502 unavailable`. |

Notes on the order:

- The host check runs first, so a request with the wrong `Host` learns nothing else, not even `/health`.
- The method check runs before the gate. A `GET` to a POST route answers `405` even without a grant.
- In a pilot, step 6 runs before the gate. The operator reads metrics with the bearer alone and needs no cookie.
- The write limit runs before body parsing. A request with a bad body still uses one of the 30 slots. A request refused with `429` does not.
- `HEAD` follows the same path as `GET`. Node sends the headers without the body. A `GET` or `HEAD` to the card index, a card, the worksheet or a live shortlist sets the reader cookie if it is missing.

### Local configuration comparison

The local [shortlist](shortlist.md) keeps edits in tab memory. Fixture mode, including the Docker preview, reads two local examples. Live mode with Perplexity uses a separate catalog and the reader cookie. In both profiles **Compare quotes** sends a snapshot to the [quote endpoint](api.md#post-apishortlistquotes). It groups entries by purchase case and returns results at one instant without reading a case file or calling a provider. In live mode a newer matching sellout can suspend a delivery quote.

```mermaid
sequenceDiagram
  actor Shopper
  participant Tab as Shortlist
  participant App as Local server
  participant Engine as Purchase case
  Shopper->>Tab: Add and confirm written terms
  Shopper->>Tab: Compare quotes
  Tab->>App: POST /api/shortlist/quotes
  loop Each configuration
    App->>App: Check identity, amounts, dates and eligibility
    App->>Engine: Compare supported paths
    Engine-->>App: Ranked paths and evidence
  end
  App-->>Tab: Breakdown and holds at one instant
  Tab-->>Shopper: Review or print checklist
```

The [live check](shortlist.md#preview-a-live-check) has a separate approval step. The server builds the plan from reviewed cards and URLs. It rebuilds that plan on approval. A product page's **Compare sellers** link only preselects the model through `readHandoff` in the browser. **Copy link** writes the comparison with `comparisonQuery`, and `readComparison` restores it. A mismatch, expiry or replay stops before dispatch.

```mermaid
sequenceDiagram
  actor Shopper
  participant Tab as Shortlist
  participant App as Local server
  participant Sources as Approved sources
  Shopper->>Tab: Choose model, market and sources
  Tab->>App: Preview one version
  App-->>Tab: Requests, manual steps and one-use approval
  alt Cancel or change selection
    Tab->>App: Discard approval
  else Approve once
    Tab->>App: Submit same fields with approval
    App->>App: Consume approval and verify scope
    App->>Sources: Send approved requests
    Sources-->>App: Independent results or failures
    App->>App: Record matching sellout time
    App-->>Tab: Dated evidence for this selection
    Tab-->>Shopper: Review evidence and confirm written terms
  end
```

### A page view

1. The browser sends `GET /` or `GET /cards/<id>`.
2. Steps 1 to 4 pass. Steps 5 and 6 do not apply to this path.
3. Step 7 applies in the hosted and pilot profiles. Without a valid grant the visitor gets the `401` access page or the passphrase form, and nothing about the card.
4. Step 9 finds the page. `/` is the single card when the catalog holds one card, and the index when it holds several. `/cards/<id>` is looked up in the catalog after URL-decoding the id.
5. If the request has no `reader` cookie the server creates a random UUID and sets it. The server does not store reader ids.
6. The server returns the HTML with `Cache-Control: no-store`. The card page links `/style.css` and `/client.js`. The index links the stylesheet only.
7. In the browser, `client.js` enables the "Check store savings" button. The button is rendered `disabled`, and a `<noscript>` note covers browsers without JavaScript.

No provider call is made. The page shows the recommendation, the source link and the retailer link without one.

### Retailer prices and stock

All six worksheets offer a separate retailer check in local live mode. Only sellers with a configured SKU receive a request. Some links require a manual check. For PROCAM, repeated copies of a single offer must agree on seller, price, currency and stock. The browser sends only the card ID. Each seller read runs independently, so a blocked page leaves the other results intact.

To add a seller, append a target in [the catalog](../src/cards.ts) and add a synthetic response in [the catalog tests](../test/retailer-catalog.test.ts). Keep the first target as the recommendation’s ordinary retailer. Use a reviewed HTTPS product URL without a query, fragment, credentials or port. Set the seller’s exact SKU, currency and `json-ld` or `microdata` format. Select `manual` and omit the SKU for a link that the server should never request. The search domain list controls which links [comparison](../src/comparison.ts) accepts separately.

The [reader](../src/retailer-snapshots.ts) checks the target’s configured format only. It ignores HTML comments, templates and text areas. It requires a single matching offer. Any URL used as an offer link or seller identifier in JSON-LD must stay on the reviewed storefront or its www alias. Seller references are checked against their linked definitions in the page. These links are checked as metadata and are never requested. When a camera name or model is present, it must include a catalog alias or equal the manufacturer part number. A conflicting name, brand, model, known manufacturer part number, GTIN or condition on the product, offer or item offered prevents both price and stock claims. Supplied GTINs must have a valid width and check digit and agree after zero padding. This applies even when the catalog has no GTIN. When the catalog has a GTIN, all supplied values must match it. When the catalog lacks a part number, a supplied part number must match the seller’s SKU. Descriptions may specify a body without a lens, a frame rate or an excluded stand. A kit, rental, import or used item needs a manual check.

The [merchant feed registry](../src/merchant-feeds.ts) also supports products without a publisher card. For a new entry, pin the first-party HTTPS URL, domestic market, currency, SKU, brand, manufacturer part number and GTIN. Define the accepted request fields and verify the complete seller configuration before accepting its offer. Keep tests offline using [synthetic structured data](../test/merchant-feeds.test.ts). `merchantFeedTargets` returns the selected destinations without reading them. After approval, `merchantFeedSnapshots` repeats the selection from the item and reads up to two pages. Neither function takes a shopper-supplied destination URL. An unrecognized variant gets no direct check.

Abt publishes its organization twice. Both definitions must agree on the same local organization ID, name, type and homepage. A MacBook listing requires the exact title, model, part, GTIN, processor, screen size, memory, storage and color, plus a new offer from that seller. A linked shipping policy can cover the whole reviewed market. A state, postal code or different country leaves the offer unconfirmed. Thomann's nested feature list supplies description text for restriction checks only. It cannot supply an identifier, price or stock.

The catalog records exceptions per target. PROCAM places the body UPC in `Product.mpn` and Glazer’s omits its leading zero. Each alias needs a matching product name and the original SKU. An offer’s own part number still has to match the manufacturer’s. Pictureline’s exact offer title `Default Title` requires a matching product name and both the expected offer SKU and UPC. Andertons and Thomann may call Nord “Clavia Nord”. A nested Thomann `Brand` must belong to the product and have exactly one plain name. Its contents cannot supply offer details.

The JSON-LD reader checks arrays, `@set`, `@list`, `@graph`, `@included`, `mainEntity`, `hasVariant` and `isVariantOf` for conflicting products or offers. A SKU in a list or structured value can contradict a matching offer. Only a single string or number can establish a match. It resolves local product and offer IDs against the reviewed page before checking for duplicate definitions. It ignores unrelated products with distinct identities. A reference by ID alone supplies no facts. Microdata supports flat metadata and a product with one nested offer. A name that needs HTML decoding or contains nested markup requires a manual check. [Response fields](api.md#post-apiretailerscheck)

```mermaid
sequenceDiagram
    actor Shopper
    participant B as Worksheet
    participant C as Local server
    participant R as Approved retailer pages
    Shopper->>B: Check retailer pages
    B->>C: POST /api/retailers/check with card ID
    C->>C: Validate card and check allowance
    par Each configured SKU
        C->>R: Anonymous HTTPS GET
        R-->>C: Product metadata or failure
    end
    C->>C: Check model SKU, currency and availability
    C-->>B: Observations and seller links
    B-->>Shopper: Show original currencies and stock
    Shopper->>B: Enter and confirm delivered USD quotes
    B->>B: Compare confirmed totals locally
```

### A buying-options comparison

1. **Compare buying options** opens `/cards/<id>/compare`. The app resolves the same catalog entry and renders the worksheet with the product name and retailer link. [Routing](../src/app.ts), [worksheet template](../src/reader/page.ts)
2. The browser starts with two quote rows. The shopper enters the seller, checkout total in USD and their assessment of the offer. **Include extra protection** reveals a plan-quote field and makes that amount part of the comparison. [Worksheet script](../src/reader/compare.js)
3. **Compare this listing** places a research result or retailer observation in the first unused option or adds one. The browser keeps the source and original listing separate from the editable estimate. `summarizeEstimate` adds only known amounts in the listing currency. A final USD charge, availability and any import or match confirmation come from the shopper. No server call or MCP setup is needed for this step.
4. **Compare quotes** runs locally and ranks confirmed, complete entries in integer cents. It reports the lowest total, a tie or a single confirmed total, and explains why other entries could not be ranked. Quotes stay on the current page. Following the retailer link sends only the card ID and `retailer_click` event. [Worksheet script](../src/reader/compare.js), [click handling](../src/reader/client.js)

The worksheet and the Codex skill have separate calculators. Use the browser walkthrough for the worksheet and the purchase-decision guide for the skill's research and quote workflow. [Browser walkthrough](testing-and-validation.md#46-buying-options-worksheet), [purchase-decision guide](purchase-decisions.md)

### A store check

1. The shopper selects "Check store savings". `client.js` sends `POST /api/offers/check` with `{"cardId": "<id>"}`.
2. Steps 1 to 3, 7 and 10 to 12 apply.
3. `checkOffers` requires exactly one key, `cardId`, with a string value (`400` otherwise) and a card with that id (`404` otherwise). The browser never names the store. The server takes the merchant from the catalog.
4. The server reads the reader session, creating the cookie if the request has none. It counts one `check` for the card. This happens before the lookup, so a check that the provider fails is still counted.
5. The server calls `deals.lookup(card)`. See [The Deals adapter](#the-deals-adapter).
6. If the result's `mode` differs from the server's mode the server answers `502 unavailable`.
7. For each offer the server removes the provider's code reference. It replaces it with a feedback token when feedback is allowed, and with `null` otherwise. See [Feedback tokens](#feedback-tokens).
8. The server answers `200` with the `Lookup` object. `checkedAt` is the time the adapter chain recorded, or the current time if it recorded none.
9. `client.js` renders the answer. It refuses a response whose `mode` differs from the page's `data-mode`.

A sequence diagram of the live case is under [A live store check](#a-live-store-check).

### An outcome report

1. The shopper opens "Share checkout outcome" under an offer, picks one of four outcomes and selects "Send feedback". `client.js` sends `POST /api/outcomes` with `{"feedbackToken": "<token>", "outcome": "<outcome>"}`.
2. Steps 1 to 3, 7 and 10 to 12 apply.
3. `recordOutcome` requires exactly the two keys, a string token and one of the four outcome values (`400` otherwise).
4. `Feedback.submit` checks the token against the request's `reader` cookie and the clock. It then makes at most one provider write for the token. See [Feedback tokens](#feedback-tokens).
5. The receipt status is mapped to an HTTP status: `recorded` 200, `access` 403, `unavailable` 404, `conflict` 409, `not_sent` 429, `unknown` 502. The body is `{"status": "<status>"}`.
6. If this call recorded the outcome, the server counts one `feedback` for the card. A replayed receipt is not counted again.

This route does not create a reader cookie. A request without the cookie that issued the token gets `404`.

### A click event

1. The shopper follows a link that carries a `data-event` attribute: the retailer link, an offer link, a code-free deal link or the store offers link. A middle click counts too.
2. `client.js` calls `navigator.sendBeacon('/api/events', ...)` with `{"cardId": "<id>", "event": "<event>"}` as `application/json`. It does not wait for the answer and never blocks the navigation.
3. Steps 1 to 3, 7 and 10 to 12 apply.
4. `countClick` requires exactly the two keys, a string `cardId` and one of the four click event names (`400` otherwise) and a known card (`404` otherwise).
5. The server adds one to the count for that card and event and answers `204` with no body. It sets no cookie.

The browser can report only the four click events. `check`, `cache_reuse` and `feedback` are counted by the server alone, and the events route refuses them.

## Purchase cases

The case pages run the decision engine on the saved values. Before rendering, they check each display field with [the postal matcher](../src/engine/postal.ts) used by outbound tools. Matching fields and links become plain notices. Only displayed part numbers and GTINs require a standalone match.

The purchase-case library in [`../src/engine/case.ts`](../src/engine/case.ts) is offline. The browser worksheet does not call it; the local [case pages](api.md#get-cases) call it to show case files. A caller supplies one `PurchaseCase`: the item, the buying context, each way to buy it (a path) and the evidence each figure cites. `compareCase` returns the paths it can rank by confirmed cash total, the reason each other path is held back, the first choice, the fallback and the difference between them. It uses three functions in the same file:

- `checkCase` rejects a record that cannot be compared: duplicate path IDs, a reference to evidence that is not in the case, or an invalid amount.
- `relationOf` decides whether a seller's listing is the item asked for, from its identifiers, condition and required variant attributes.
- `assess` gives each path its total or the reason it is not ranked: an unsupported import, an exclusion, a sold-out item, uncertain eligibility, or incomplete or estimated costs.

A case also keeps what the shopper asked SimplyCodes about, under `platform`: the last store check for each path's domain in `platform.stores`, and the last code check for each seller host in `platform.lookups`, as a dated summary that cites its evidence entry. Neither holds a link or a code reference; the case server keeps code references in memory only. `validateCase` in [`../src/engine/load.ts`](../src/engine/load.ts) is the one gate for a case: `parseCase` applies it to a case file, and the case server applies it before it keeps any change, so every case the server holds can be saved and read back.

`compareCase` returns the assessment instant in `asOf`. The case sets that instant, so replaying a saved decision never depends on the machine clock. [Stock checks](purchase-decisions.md#when-to-refresh-stock) use the 24 hours through that instant. `supports` checks whether each piece of evidence can establish the cited fact. Insufficient evidence can hold a quote with a `reason` and an actionable `nextCheck` while retaining its total. The comparison and checkout brief carry all holds in `reasons`, the first in `reason`, and any stock issue in `stockIssue`. Both list unsupported amounts by kind in `unconfirmed`, independently of that primary reason. Shopper observations, matching seller pages and search leads can support estimates. An unsupported estimate contributes no amount to the total or provisional ranking. If a credit lacks evidence, the aggregate credit stays unknown. Out-of-pocket stays unknown only for a credit taken at checkout; a credit paid later or redeemed elsewhere leaves the cash total as the amount to pay, so a weakly backed later credit never removes a confirmed cash total from the ranking. The case page flags the unsupported credit without showing a redeemable amount.

Before ranking, `compareCase` checks each proposed price match against an independent competitor offer. The seller names (ignoring case and repeated whitespace) and registrable domains must differ. A seller page must be on the seller host or a subdomain within the same registrable domain. A single seller page cannot establish both offers, even if its URL was omitted. A shopper’s notes can describe both offers. Any region, voltage or configuration that either listing states must appear and agree on both. Sibling subdomains of a store count as one seller. The domain check includes private suffixes so distinct storefronts on a shared hosting platform can compete. If the pair fails the item, seller, stock or eligibility checks, the engine records `match_unavailable` even if the seller has yet to approve the match. It keeps existing seller holds first and includes the competitor checks in `nextCheck`. Missing or estimated costs alone still allow a price-match discussion. When the competitor’s item price or discounts need confirmation, that check stays visible alongside a requesting seller hold.

`couldChange` names the cheaper held path most likely to change the first choice, with its total and what to check. `confirmed` means every cash amount is confirmed and only stock or a credit's terms remain; such an offer comes before any other. It is `null` without a first choice, and never names a path that is sold out or whose stock was last seen sold out, in its own check or a later one of the same stock, excluded, a different item or an unavailable match.

Credits stay beside the total, and a single ranked path has no fallback and no saving. The library checks no inventory and places no order. [`../test/engine-case.test.ts`](../test/engine-case.test.ts) holds worked cases, and the [engine design](superpowers/specs/2026-12-07-purchase-decision-engine-design.md) describes the planned integrations.

## The Deals adapter

### The interface

`Deals` in [`../src/contract.ts`](../src/contract.ts) is the only way the server reaches savings data.

| Member | Purpose |
|---|---|
| `lookup(card)` | Returns a `ProviderLookup` for the card's store. This is a `Lookup` whose offers carry the provider's `codeRef` instead of a `feedbackToken`, and whose `checkedAt` is optional. |
| `report(merchant, codeRef, outcome)` | Sends one checkout outcome to the provider. Resolves only when the provider acknowledged it. |
| `close()` | Optional. Releases provider resources at shutdown. |

An adapter signals failure by throwing a `DealsError` with a status, a code (`access`, `rate_limited`, `unavailable` or `pilot_budget_exhausted`) and an optional `retryAfterSeconds`.

`server.ts` builds the chain once at startup:

```text
app.ts  ->  cachedDeals (cache.ts)  ->  fixtureDeals (fixture.ts)        when DEALS_MODE=fixture
                                    ->  createLiveDeals (live.ts)        when DEALS_MODE=live
```

### Layer 1: the fixture adapter

`fixtureDeals` returns the same answer for every card: mode `fixture`, merchant `example.com`, state `offers`, two example offers and one code-free deal, all on `example.com`. No offer has a code reference, so no feedback token is ever issued in fixture mode. `report` throws.

### Layer 2: the live MCP client

`createLiveDeals(apiKey, { fetch, timeoutMs, budget })` uses two required tools and one optional verification tool. The endpoint and tool names are constants in [`../src/deals/live.ts`](../src/deals/live.ts).

| Item | Value |
|---|---|
| Endpoint | `https://mcp.axioms.ai/mcp/deals` |
| Transport | MCP Streamable HTTP, through `StreamableHTTPClientTransport` from the SDK |
| Lookup tool | `axioms_resolve_checkout` |
| Report tool | `report_code_outcome` |
| Optional store check | `get_merchant_verification` when discovered |
| Credential | `AXIOMS_API_KEY`, trimmed, sent as `Authorization: Bearer <key>` |
| Client name sent at initialization | `productai-commerce`, using the [package version](../package.json) shared by [both clients and the plugin request guard](../src/mcp-info.ts) |

**No key.** If the key is missing or blank, every call fails with `403 access` before any request is sent. Outside a pilot the server still starts in this state.

**Session reuse.** The deals adapter shares one MCP session across store checks and reports. Nothing is sent at startup. The first lookup or report opens the session, and every later call reuses it.

- The open runs under its own abort signal, not under the deadline of the call that started it. A second call that arrives during the open waits for the same open.
- Each waiting call gives up at its own deadline. When the last waiter gives up, the open is aborted and the next call starts a fresh one.
- The provider must issue a session ID. Discovery reads `tools/list` until it finds both checkout and reporting. A missing session ID, repeated cursor or need for an eleventh page fails with `502 unavailable`. A list ending without both required tools fails with `403 access`.
- Checkout starts before any extra pages for optional store verification. The session runs that optional search once, even if it fails. Both stages together read at most ten pages. An optional discovery failure leaves a successful checkout usable with `store: null`.
- A failed open normally releases its negotiated session with one `DELETE` bounded by one second, then closes locally.
- A POST `404` or closed MCP connection retires the lost session without `DELETE` or replay. Calls already using it can finish before local cleanup. The next required call opens a fresh session.
- `close()` ends the session with one `DELETE`, bounded by one second.

**Timeouts.** Each lookup and each report has one deadline, 10 seconds by default. `server.ts` does not change it. The deadline covers waiting for the session and the tool call itself. When it passes, the HTTP request is aborted and the call fails with `504 unavailable`. No MCP `notifications/cancelled` request follows, so a timed-out tool call sends nothing further. The one exception is a session that is still being opened when the deadline passes: once the provider has issued a session id, the server ends that session with one `DELETE`, under its own one-second deadline, and in a pilot that `DELETE` counts against the allowance. Every outbound request runs under a deadline: one made outside any deadline is refused unsent with `504 unavailable`. In a live pilot, a report's one deadline also covers any wait for a feedback place. The SDK's own reconnection is turned off (`maxRetries: 0`).

**What a cold lookup sends.** With one discovery page, the first check after startup sends these requests.

| Order | Request | Carries |
|---|---|---|
| 1 | `POST` `initialize` | Client name and version |
| 2 | `POST` `notifications/initialized` | Nothing else |
| 3 | `GET` standing stream | Opened by the SDK once the provider accepts request 2 with `202`. A `405` answer is accepted. |
| 4 | `POST` `tools/list` | A cursor on later pages |
| 5 | `POST` `tools/call` | `name: axioms_resolve_checkout`, `arguments: { merchant, limit: 3 }` |
| 6 | `POST` `tools/call` | `name: get_merchant_verification`, `arguments: { merchant }`. Sent only when discovery listed the tool, and always after request 5. |

Additional required discovery pages precede request 5. Optional discovery pages follow request 5. A warm lookup sends request 5 and, when available, request 6. Shutdown adds one `DELETE`. The merchant is the card's `merchant` field from the catalog. The lookup sends nothing about the shopper, the card or the product.

The SDK starts request 3 without waiting for it, so it can overlap request 4. The tests do not assert their relative order. The request list rests on tests that run SDK version 1.32.2 against a stub. It has not been confirmed against the live provider in this guide. See [provider access](provider-access.md) for observed costs.

**Every request is sent with `redirect: 'error'`.** A provider redirect fails the call.

**HTTP status mapping.**

| Provider response | Result |
|---|---|
| `2xx` | Passed to the SDK |
| `405` to a non-POST request | Passed to the SDK (the provider offers no standing stream) |
| `401`, `403` | `403 access` |
| `429` | `429 rate_limited`, with the delay from `Retry-After` when it is whole seconds or an HTTP date. On a lookup it also starts the hold described below. |
| `408`, `504` | `504 unavailable` |
| `404` to a POST | Session lost, then `502 unavailable` |
| Anything else | `502 unavailable` |

**Result mapping.** `mapCheckout` in [`../src/deals/result.ts`](../src/deals/result.ts) validates the provider's envelope and fails closed. A result that does not match the expected contract becomes `502 unavailable`. It never becomes a partial answer.

- The envelope must have `contract: "axioms/1"`, `price: null` and `price_status: "no_live_price_source"`.
- The returned merchant domain must be a reviewed spelling of the card's merchant: an optional `http://` or `https://`, an optional `www.`, the domain, an optional regional start page such as `/en-au`, an optional single trailing `/`. A regional page adds the caveat `regional_storefront`, because a code may be for another country. The separate store check accepts no regional page: it has no place for that warning.
- The verdict sets the state: `VERIFIED_OK` gives `offers` or, with no offers, `empty`. `CONFIDENT_NO` gives `scoped_negative` and must name at least one channel. `UNTESTED` gives `untested`. `WITHHELD` gives `withheld`. Any other verdict is refused.
- A merchant the provider does not know gives the state `unresolved`.
- Named access refusals become `403 access`. Named rate refusals become `429 rate_limited`.
- Required offer evidence (test status, code reference shape, dates, store URL) must be well formed or the whole result is refused. Optional display terms (percent, minimum spend, end date) fail soft: a malformed value becomes `null`.
- Code-free deals are read only for the states `offers`, `empty` and `untested`.
- An answer that holds the codes themselves, as on a paid plan, goes through `withoutCodes` before it leaves the client. Only numbers, dates, the test status and known channel names remain, with the caveat `codes_withheld`.

`lookup(card)` then calls `projectCheckout`, which applies the per-card link rules described under [Security properties](#security-properties) and keeps at most five deals.

**Hold after a rate limit.** When the provider rate-limits a lookup, as an HTTP `429` or as a named rate refusal in the tool result, `lookupMerchant` holds later lookups until the provider's delay has passed, or for 30 seconds when the provider gave none. A held lookup fails at once with `429 rate_limited` and `retryAfterSeconds` set to the remaining whole seconds. It sends neither the checkout call nor the store check, so it reserves nothing from a pilot budget. The hold keeps the longest delay the provider asked for and ends by time alone: a lookup that was already in flight and then succeeds, or a later rate limit with a shorter delay, does not end it early. The hold is in memory, per process, and covers every store. Reports are not held. Other failures, such as `unavailable` or a timeout, start no hold. A stored answer in the cache is still served during a hold, because it never reaches the live adapter.

**Reports.** `report` calls `report_code_outcome` with `{ merchant, code_ref, outcome }`. The receipt must echo the same merchant, code reference and outcome with `recorded: true`, a valid `received_at` and a `standing_note`. Anything else is `502 unavailable`.

### The store check

`lookupMerchant` starts `axioms_resolve_checkout` and then `get_merchant_verification` on the same session, each under its own deadline started at the same moment. Discovery still requires only the lookup and report tools; the store check tool is called only if discovery saw it. The store check never opens a session and never keeps an opening session alive.

It fails soft. `mapVerification` in [`../src/deals/result.ts`](../src/deals/result.ts) returns `store: null` for a refusal, a rate or pilot budget refusal, a timeout, a malformed record, a `WITHHELD` verdict, a record for another merchant, a caveat saying nothing is asserted, or a `meta.source` other than `simplycodes_scssl`. A checkout failure is reported at once and mapped as before. A successful answer waits for the store check at most until that call's deadline, which ends with the checkout's.

Only three fields are shown: the verdict, `working_count` and `last_verified_at` (plus a "May be out of date" note when the record says it is stale). `working_rate`, `tested_count`, coverage and the capsule are left out, because the tool's own schema says the rate is not a redemption rate and the count's unit is ambiguous. The store check travels with the stored answer, so a reused answer keeps its date. Cache lifetime still comes only from the checkout answer.

### Layer 3: the cache wrapper

`cachedDeals` wraps either adapter. It is described under [Answer reuse](#answer-reuse). It passes `report` and `close` straight through. A report does not clear a stored answer.

### The pilot budget

A live pilot gives the live adapter a `PilotBudget(limit, feedbackLimit)` built from `PILOT_REQUEST_LIMIT` and `PILOT_FEEDBACK_LIMIT`. Fixture pilots and non-pilot servers have no budget.

- **What is counted.** The budget counts every outbound HTTP request immediately before dispatch, including setup, the standing `GET`, each `tools/list` and `tools/call`, and the closing `DELETE`. With one discovery page, a cold lookup costs six and a warm one two, or one fewer each when the provider does not list the store check tool. Each additional page costs one more request. The checkout request is always dispatched first, so with one request left the checkout gets it and the store check becomes `store: null`.
- **When it is exhausted.** The request is not sent and the call fails with `429 pilot_budget_exhausted`. A limit of zero prevents even initialization.
- **A failed request still counts.** A request the provider throttles has been sent, so it is spent.
- **A reused answer costs nothing.** It never reaches the live adapter.
- **Feedback has its own ceiling inside the total.** `withFeedback` refuses a report when the request budget is spent or when sent reports have reached `feedbackLimit`. When sent plus pending reports have reached `feedbackLimit` and at least one of them is still pending, the report waits, within its own 10-second deadline, for a pending report to be sent or released, and then checks again: it is refused with `pilot_budget_exhausted` if the place was spent, and goes ahead if it was released. A wait that outlasts the deadline ends as a timeout before dispatch, with `504 unavailable` and the receipt `unknown`. It reserves one feedback slot, and the slot becomes spent at the moment the `report_code_outcome` request is dispatched. If the call fails before that request is sent, the reservation is released.
- **There is no refill.** The counters only go up. They reset when the process restarts.
- The operator reads the counters as `pilotBudget` in `GET /api/metrics`.

### A live store check

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser client.js
    participant A as app.ts
    participant C as cache.ts
    participant L as live.ts
    participant P as SimplyCodes MCP endpoint

    B->>A: POST /api/offers/check with cardId
    Note over A: Host, method, gate, Origin, write limit, body
    A->>A: Find card, read reader session, count check
    A->>C: lookup(card)
    alt Stored answer is still valid
        C->>C: Count cache_reuse for this card
        C-->>A: Copy of stored answer with reused true
    else No stored answer for this store
        C->>L: lookupMerchant(merchant)
        opt No open MCP session
            L->>P: POST initialize
            P-->>L: Session id
            L->>P: POST notifications/initialized
            L->>P: GET standing stream
            L->>P: POST tools/list until both required tools appear
            P-->>L: Tool names and optional cursor
        end
        par Checkout starts first
            L->>P: POST tools/call axioms_resolve_checkout with merchant and limit 3
            P-->>L: Checkout envelope
            L->>L: Validate and map within the 10 second deadline
        and Optional verification on the same session
            opt More pages and verification still unknown
                L->>P: Continue tools/list within ten pages total
            end
            opt Store check tool listed and budget available
                L->>P: POST tools/call get_merchant_verification with merchant
                P-->>L: Verification record or an empty store check on failure
            end
        end
        L-->>C: Merchant answer
        C->>C: Stamp checkedAt and store until expiry
        C-->>A: Answer with links projected for this card
    end
    A->>A: Drop code references, issue feedback tokens
    A-->>B: 200 Lookup JSON
    Note over A: Log operation, durationMs, state, status
```

In a live pilot each request to the provider is first counted against the budget.

## Answer reuse

`cachedDeals` in [`../src/deals/cache.ts`](../src/deals/cache.ts) keeps the last answer for each store so that repeated checks do not repeat provider calls.

| Rule | Behaviour |
|---|---|
| Setting | `LOOKUP_CACHE_SECONDS`, default 900. `0` turns reuse off: every check calls the adapter and concurrent checks are not shared. |
| Key, live adapter | The card's merchant in lower case. Cards for the same store share one provider read. |
| Key, other adapters | The lower-case merchant plus the host name of the card's retailer URL. This applies to the fixture adapter, which has no merchant-level read. |
| What is stored | Every valid answer, whatever its state, including `unresolved`. Errors are never stored. |
| Lifetime | From the moment the provider call resolves, for `LOOKUP_CACHE_SECONDS`, or until the provider's own expiry if that is earlier. The provider's expiry is `generated_at` plus `ttl_seconds` and applies only when the provider reports a numeric TTL. An answer that is already past that expiry on receipt is not stored. |
| Boundary | An answer is reused up to the last millisecond of its lifetime and fetched again at the boundary. |
| In-flight sharing | Concurrent checks for the same key share one provider call. The check that started the call and the checks that joined it all get the same fresh answer. None of them is marked `reused`. |
| Failure | A failed call rejects every check waiting on it. Nothing is stored and nothing is retried. An expired answer is never served in place of an error. |
| Isolation | Each caller gets its own deep copy. Changing a returned answer does not change the stored one. |
| Cleanup | Each time an answer is stored, expired answers for other stores are removed. |

**Per-card projection.** With the live adapter the stored answer is the store-level read. Links are filtered for the asking card each time, so two cards with different retailer hosts can share one read and still get different links.

**The `reused` flag.** Only an answer served from the stored entries carries `reused: true`. A fresh answer has no `reused` field, and neither has an answer a check got by joining another check's in-flight call. The reader then shows "Previous answer reused." and the original check time.

**`checkedAt`.** The cache stamps each answer with the time the provider call resolved, unless the adapter already supplied a time. A reused answer keeps the original `checkedAt`, so it is older than the request.

**The `cache_reuse` metric.** `server.ts` gives the cache an `onReuse` hook that counts `cache_reuse` for the card that asked. It fires once for each check answered from a stored answer and once for each check that joined a call that then succeeded, although a joined check's answer is not marked `reused`. `check` is counted for every accepted check, reused or not.

**Feedback tokens are not reused.** `app.ts` issues new tokens on every check, including a check answered from a stored answer.

## Feedback tokens

A feedback token lets a shopper report a checkout outcome without the browser ever seeing the provider's code reference. The logic is in [`../src/feedback.ts`](../src/feedback.ts).

### Issue

`checkOffers` issues a token for an offer only when all of these hold:

- the server is in `live` mode;
- the pilot has not turned feedback off (it is off in a fixture pilot and in a live pilot whose feedback limit is zero);
- the lookup state is `offers`;
- the offer has a code reference.

Every other offer gets `feedbackToken: null`. Code-free deals never carry one.

### Binding and expiry

A token is a random UUID. The server stores, per token: the reader session id, the card id, the card's merchant, the code reference, the expiry time and a state.

- The token works only with the `reader` cookie of the session that ran the check. Another reader, or a request with no cookie, gets `unavailable`.
- The token expires 30 minutes after issue. An expired token gets `unavailable`, even if its outcome was recorded.
- Expired entries are deleted by a sweep that runs every 60 seconds.

### States and receipts

| Entry state | Meaning | Receipt status | HTTP |
|---|---|---|---|
| `ready` | Issued, nothing submitted | (none until a submission) | |
| `sending` | A provider write is in progress | `conflict` for any second submission | 409 |
| `recorded` | The provider acknowledged the outcome | `recorded` | 200 |
| `access` | The provider refused access | `access` | 403 |
| `not_sent` | The pilot budget stopped the report before it was sent | `not_sent` | 429 |
| `unknown` | No confirmed acknowledgment: a timeout, a provider failure or an invalid receipt. Also a live pilot report whose deadline passed while it waited for a feedback place. | `unknown` | 502 |
| (no usable entry) | Unissued, expired, or bound to another reader | `unavailable` | 404 |

Rules:

- The first valid submission moves the entry from `ready` to `sending`, stores the outcome and makes the one provider write.
- The entry never returns to `ready`. Each token leads to at most one provider write.
- A later submission with the **same** outcome replays the stored receipt without contacting the provider.
- A later submission with a **different** outcome gets `conflict`.
- An `unknown` outcome is never retried, because the provider may have recorded it.
- A receipt names the card only on the call that recorded the outcome. That is what makes the `feedback` metric count once per recorded outcome and not once per attempt.

## Access profiles

A profile is chosen by environment variables at startup. The gate itself is `createGate` and the request handler in [`../src/app.ts`](../src/app.ts). Startup validation is in [`../src/server.ts`](../src/server.ts) and [`../src/pilot.ts`](../src/pilot.ts). [Configuration](configuration.md) lists every variable.

### Comparison

| | Local | Hosted | Pilot | Fixture preview |
|---|---|---|---|---|
| Selected by | Default | `PUBLIC_HOST` and `ACCESS_TOKEN` | Hosted settings plus `PILOT_MODE=1` and `PILOT_OPERATOR_TOKEN` | `FIXTURE_LISTEN_ALL=1` in fixture mode |
| Modes | `fixture` or `live` | `fixture` or `live` | `fixture` or `live` | `fixture` only |
| Listen address | `127.0.0.1` | `0.0.0.0` | `0.0.0.0` | `0.0.0.0` when `FIXTURE_LISTEN_ALL=1` in fixture mode, which the `Dockerfile` sets. Otherwise `127.0.0.1`. |
| Allowed `Host` | `127.0.0.1:<port>` or `localhost:<port>`, where `<port>` is the port the server listens on. The port may be left out only on port 80. | `PUBLIC_HOST` exactly, in any letter case, with no port | Same as hosted | Same as local |
| Expected `Origin` on POST | `http://` plus the request's `Host` header | `https://<PUBLIC_HOST>` | `https://<PUBLIC_HOST>` | Same as local |
| `reader` cookie | `HttpOnly; SameSite=Strict` | `HttpOnly; SameSite=Strict; Secure` | `HttpOnly; SameSite=Lax; Secure` | Same as local |
| `access` cookie | None | `Max-Age=43200; HttpOnly; Secure; SameSite=Strict` | `Max-Age=43200; HttpOnly; Secure; SameSite=Lax` | None |
| `Strict-Transport-Security` | No | Yes | Yes | No |
| How a visitor gets in | Opens the URL | Opens any page address with `?access=<token>` once. The server sets a grant cookie and redirects to the same path without the query. | Enters the passphrase (the value of `ACCESS_TOKEN`) in the form the server shows. The form posts to `/pilot/access`. `?access=` is ignored. | Opens the URL |
| Limit on visitors | None | None. Each access link visit issues a new grant. | `PILOT_GRANT_LIMIT` grants per process, default 25. A correct passphrase from a browser that already holds a valid grant uses none. After that the form answers `503` to a browser without a valid grant. | None |
| Who reads metrics | Anyone who can reach the loopback address | Anyone holding a valid grant | Only a request with `Authorization: Bearer <operator token>`. A grant cookie is not accepted. | Same as local |
| Per-grant write limit | No | No | 30 POSTs per 60 seconds | No |
| Provider request budget | No | No | Live pilot only | No |
| Feedback tokens | Live mode | Live mode | Live mode with `PILOT_FEEDBACK_LIMIT` above zero | Never |
| Refused at startup, beyond the common checks | Nothing | Half of the host and token pair, a malformed `PUBLIC_HOST`, a short `ACCESS_TOKEN` | The hosted refusals, plus bad pilot secrets or limits | Nothing |

The last row is spelled out below. All profiles refuse to start when `VERCEL=1`, whatever else is set: the server stops before it reads any other setting or opens a port, with `Vercel deployment is disabled. Rehearse fixtures locally and run live pilots on a single controlled instance.` All profiles also refuse to start on a bad `PORT`, a `DEALS_MODE` other than `fixture` or `live`, a `LOOKUP_CACHE_SECONDS` that is not a whole number of zero or more, or a catalog with a repeated card id. When `PILOT_MODE` is unset, every profile also refuses to start if `PILOT_REQUEST_LIMIT`, `PILOT_FEEDBACK_LIMIT`, `PILOT_GRANT_LIMIT` or `PILOT_OPERATOR_TOKEN` is set to a non-empty value. With `PILOT_MODE=0` they are ignored. Each profile adds its own refusals:

| Profile | Also refused at startup |
|---|---|
| Local | Nothing more. Live mode without `AXIOMS_API_KEY` starts, and every check then answers `403 access`. |
| Hosted | Only one of `PUBLIC_HOST` and `ACCESS_TOKEN` set (an empty value counts as unset). A `PUBLIC_HOST` that is not a host name alone: a scheme, port, path, space or user part is refused. An `ACCESS_TOKEN` shorter than 24 characters. |
| Pilot | Everything hosted refuses, plus: `PILOT_MODE` other than `0` or `1`. No hosted settings. An `ACCESS_TOKEN` with surrounding whitespace. A `PILOT_OPERATOR_TOKEN` that is missing, shorter than 24 characters, has surrounding whitespace or equals `ACCESS_TOKEN`. A `PILOT_GRANT_LIMIT` that is not a whole number of at least 1. In live mode also: an `AXIOMS_API_KEY` that is missing, blank or equal to either other secret, a missing or invalid `PILOT_REQUEST_LIMIT`, and a `PILOT_FEEDBACK_LIMIT` that is invalid or larger than `PILOT_REQUEST_LIMIT`. |
| Fixture preview | Nothing more. |

Startup error messages name the setting and never print its value.

Points that are easy to miss:

- **Hosted expects a TLS-terminating proxy in front.** The server itself speaks plain HTTP. It sets `Secure` cookies, sends HSTS and requires an `https://` origin on every POST. The server never reads `X-Forwarded-*` headers.
- **The grant cap in a pilot counts grants issued, not people present.** It is never reduced. A visitor who enters the passphrase again in a browser that holds a valid grant keeps that grant and uses no more. A visitor who enters it on two devices, or after the grant has expired, uses two grants.
- **A wrong passphrase is checked before the cap.** When the pilot is full, a wrong passphrase still answers `401`, whatever the cookie. A correct one answers `503`, unless the browser already holds a valid grant, which is redirected.
- **The container preview keeps the loopback host rule.** The `Host` header must name the port the process listens on. Publishing the container port on a different host port makes every request fail the host check.
- The reason the pilot uses `SameSite=Lax` and the other profiles use `Strict` is not stated in the code.
- How the container preview is built and run is covered in [deployment](deployment.md#3-docker-fixture-preview).

### Grants

A grant is the server's record that a browser passed the gate.

- The grant id is 32 random bytes in hex. It is the value of the `access` cookie. The cookie never holds the token or passphrase.
- A grant lasts 12 hours. It is valid while its expiry is in the future. The cookie's `Max-Age` is the same 12 hours.
- Expired grants are deleted by the 60 second sweep.
- A request with a valid grant cookie passes the gate for pages, assets and the API routes.

### The access decision

```mermaid
flowchart TD
    R["Request"] --> H{"Host header allowed?"}
    H -- "no" --> E403["403 invalid_request"]
    H -- "yes" --> PG{"Pilot, GET or HEAD to /pilot/access?"}
    PG -- "yes" --> R303["303 to / with no-store"]
    PG -- "no" --> M{"Method fits the route?"}
    M -- "no" --> E405["405 with Allow header"]
    M -- "yes" --> HL{"Path is /health?"}
    HL -- "yes" --> OK["200 status ok"]
    HL -- "no" --> PE{"Pilot and path is /pilot/access?"}
    PE -- "yes" --> PF["Passphrase exchange: 303 with a new grant or the existing one, or 400, 401, 403, 413, 415, 503"]
    PE -- "no" --> PM{"Pilot and path is /api/metrics?"}
    PM -- "yes" --> OB{"Operator bearer matches?"}
    OB -- "yes" --> MET["200 metrics"]
    OB -- "no" --> E401B["401 JSON access"]
    PM -- "no" --> G{"Hosted settings present?"}
    G -- "no: local or fixture preview" --> OPEN["Continue: metrics, page, asset or POST checks"]
    G -- "yes" --> Q{"Hosted without pilot, not an API route, and the access query matches the token?"}
    Q -- "yes" --> X303["303 to the same path with a new grant cookie"]
    Q -- "no" --> GC{"Valid, unexpired access cookie?"}
    GC -- "yes" --> OPEN
    GC -- "no" --> W{"What was requested?"}
    W -- "API route" --> E401J["401 JSON access"]
    W -- "pilot, any other path" --> E401P["401 passphrase form"]
    W -- "hosted, any other path" --> E401H["401 access page"]
```

The API routes are `/api/offers/check`, `/api/claims/check`, `/api/comparison`, `/api/outcomes`, `/api/events` and `/api/metrics`.

## In-memory state

The server writes nothing to disk. This table lists everything it holds and what a restart does to it.

| State | Held in | Lifetime while running | After a restart |
|---|---|---|---|
| Metric counts and the `since` time | `Metrics` | Until the process ends | Counts are zero and `since` is the new start time. |
| Access grants | `createGate` in `app.ts` | 12 hours each | All gone. Every hosted visitor needs the access link again and every pilot visitor needs the passphrase again. |
| Count of pilot grants issued | `createApp` | Until the process ends | Zero. The full `PILOT_GRANT_LIMIT` is available again. |
| Write timestamps per grant | On each grant | A rolling 60 seconds | Gone with the grants. |
| Feedback tokens and receipts | `Feedback` | 30 minutes each | All gone. An outcome sent with an old token answers `404`. A receipt that was `recorded` or `unknown` can no longer be replayed. |
| Stored answers and in-flight calls | `cachedDeals` | Up to `LOOKUP_CACHE_SECONDS` each | Empty. The next check for each store calls the provider. |
| Hold after a provider rate limit | `createLiveDeals` | Until the longest delay the provider asked for has passed, 30 seconds for a rate limit without one | Gone. The next check calls the provider. |
| Pilot budget counters | `PilotBudget` | Until the process ends | Zero spent. The full `PILOT_REQUEST_LIMIT` and `PILOT_FEEDBACK_LIMIT` apply again, whatever was spent before. |
| Claim session, pending IDs, retry times and allowance | `createLiveTruth`, `createClaimCheck` | Pending IDs until a result, session until close or failure, allowance until restart | Cleared |
| [Product discovery](api.md#product-discovery) | Separate reader-bound approvals and ten searches per local process | Two minutes per approval, allowance lasts until restart | Reset |
| Live research allowance | `createApp` | Until restart | Reset to 20 |
| The deals MCP session | `createLiveDeals` | Until closed or lost | Closed with a `DELETE` on a clean shutdown. The next call opens a new one, which costs the session setup requests again. |

Two things are not server state:

- **Reader session ids.** The server creates the id and sets the cookie but keeps no list of them. A `reader` cookie survives a restart. The feedback tokens bound to it do not.
- **The catalog and the static assets.** They are read from source at startup. A change needs a restart.

Because all of this is per process, two instances behind one address would each have their own grants, budgets, counts and stored answers. `server.ts` refuses to start on Vercel for this reason.

## Logging and privacy

### What is logged

The application writes two kinds of line.

**One line at startup**, through `console.log`:

```text
Listening on http://<address>:<port> (<mode>[, hosted as https://<PUBLIC_HOST>])
```

**One line per answered API request**, through `console.info`, as JSON with exactly these fields:

| Field | Content |
|---|---|
| `operation` | `discovery_rates` for `/api/discovery/rates`, `lookup` for `/api/offers/check`, `claim` for `/api/claims/check`, `comparison` for `/api/comparison`, `feedback` for `/api/outcomes`, `event` for `/api/events`, `metrics` for `/api/metrics` |
| `durationMs` | Whole milliseconds from the start of the handler to the reply |
| `state` | The lookup state, claim status, receipt status or error code. `counted` for an accepted click. `ok` for successful research or a metrics read. |
| `status` | The HTTP status |

Example lines:

```json
{"operation":"lookup","durationMs":2,"state":"offers","status":200}
{"operation":"feedback","durationMs":0,"state":"unavailable","status":404}
{"operation":"event","durationMs":0,"state":"counted","status":204}
{"operation":"metrics","durationMs":0,"state":"ok","status":200}
```

A failed reference-rate read uses a bounded `state` value. `rate_transport` covers a failed request or interrupted stream, `rate_response` a rejected HTTP response or size limit, `rate_invalid` malformed XML or invalid quotes, and `rate_date` an unusable publication date. The public reply stays generic.

Refused API requests are logged the same way, with the error code as `state`, for example `invalid_request` with `403` or `access` with `401`.

### What is not logged

- Page views, asset requests, `/health`, the passphrase exchange and the access link exchange write no line at all.
- A `405` on `/api/metrics` writes no line.
- No line contains the card id, the store, the path, the query string, a request body or a provider response.
- No line contains an IP address, a user agent, a cookie, a reader session id, a grant id, a feedback token, a code reference, the access token, the operator token or the provider key.

At startup each rejected local photo override writes one fixed warning to standard error, `Ignored invalid product photo override.` A missing override is silent. The server tries the bundled photo in both cases.

Startup failures are thrown errors that Node prints. Their messages name settings and never include a secret value.

The application's own code makes no other logging calls. The SDK client and Streamable HTTP transport modules that `live.ts` imports (version 1.32.2) contain no logging calls either. Other SDK modules were not checked.

### What is stored and sent

| Place | Data |
|---|---|
| Metrics | The start time, and a count per card id and event name. No address, cookie, session or user agent. |
| Provider lookup | The store's domain and `limit: 3`, with the provider key in the `Authorization` header. |
| Claim check | The displayed catalog statement or the pending check ID sent to Axioms. |
| Search | Product and category terms, recognized filters and scoped policy terms. Optional ZIP for pickup. |
| Optional Claude advisor | Product, prompt, selected listing fields and evidence statuses. |
| Provider report | The store's domain, the code reference and the outcome, with the same header. |
| Click beacon from the browser | The card id and the event name. |
| Browser cookies | `reader`: a random UUID. `access`: a random grant id. Both `HttpOnly`. |

The server sends `Referrer-Policy: no-referrer` on its responses. The one exception is the pilot passphrase form, which uses `same-origin`. Offer links open in a new tab with `rel="noopener"`.

## Security properties

| Property | Mechanism | Where |
|---|---|---|
| Secrets are compared in constant time | The offered value and the expected value are each hashed with SHA-256. The two digests, always the same length, are compared with `timingSafeEqual`. This covers the access token, the pilot passphrase and the operator bearer. | `createGate` and the pilot metrics branch in `app.ts` |
| The shared secret is not kept in the browser | A correct token or passphrase is exchanged for a random grant id. The redirect drops the query string. | `createGate`, `redirectWithGrant` |
| A wrong token gives no hint | A wrong, empty or missing access token gets the same `401` page, byte for byte. The page does not echo the requested address. Unknown pages also answer `401` without a grant, not `404`. | Gate in `app.ts` |
| Cookies are out of reach of scripts and other sites | `HttpOnly` and `SameSite` always. `Secure` whenever the site has an HTTPS origin. | `readerSession`, `createGate.issue` |
| Only the expected host is served | The `Host` header is compared with the profile's allowed host before anything else. | `allowedHost` |
| Cross-site writes are refused | Every POST must carry an `Origin` header equal to the expected origin. A missing or `null` origin fails. The pilot passphrase form has the same check. | Steps 5 and 10 of the pipeline |
| Request bodies are bounded | The body is read in chunks and abandoned once it passes 4096 bytes or 32 KiB for shortlist quotes (`413`). The media type must match (`415`). The JSON must be an object with exactly the expected keys (`400`). | `readBody`, `readInput`, the API handlers |
| The browser cannot choose the store | The check body carries a card id only. The merchant comes from the catalog. Extra keys are refused. | `checkOffers` |
| Redirects stay on this site | After the access link, the redirect goes to the request path only if it is a plain path of letters, digits and `. _ ~ -` segments. Otherwise it goes to `/`. After the passphrase form, `returnTo` must be `/` or the exact path of a catalog card. | `plainPath`, `pilotPaths` |
| Provider links are validated | A destination must start with `https://`, contain no whitespace, backslash or control character, have no user part and no port, and parse as a URL. Its host must then be exactly one of: the card's merchant, the host of the card's retailer URL, `simplycodes.com` or `www.simplycodes.com`. A fixture answer may also link to its own example merchant. A link that fails becomes `null`. The offer or deal is kept and shown without a link. | `destinationHost`, `safeHttps`, `permitLinks` (called by `projectCheckout`) in `result.ts` |
| Provider data is validated and fails closed | The envelope, merchant, verdict and offer evidence are checked field by field. A mismatch is `502 unavailable`. The server also refuses an answer whose mode differs from its own. | `mapCheckout`, `verifyReceipt`, `checkOffers` |
| Provider requests cannot be redirected | Every request uses `redirect: 'error'`. | `openSession` in `live.ts` |
| Code references stay on the server | `checkOffers` strips `codeRef` from every offer. The browser gets an opaque token bound to its session, or `null`. | `checkOffers`, `Feedback` |
| At most one write per feedback token | See [Feedback tokens](#feedback-tokens). | `Feedback.submit` |
| Provider and card text is escaped in the reader | `escapeHtml` replaces `&`, `<`, `>`, `"` and `'`. The server uses it for every card field in the page. The browser script uses it for titles, the merchant, channel names, link addresses and date attributes. Unknown caveat identifiers are replaced by a fixed sentence and never shown. Status messages are set with `textContent`. | `client.js`, `page.ts` |
| Errors are sanitized | Clients see only fixed error codes and receipt statuses. Provider messages and response bodies are never forwarded. | Error mapping in `app.ts`, `refusalError` in `result.ts` |
| Responses carry hardening headers | `X-Content-Type-Options: nosniff` and `Referrer-Policy` on every response after the host check. HSTS when hosted. `Cache-Control: no-store` on every JSON and HTML response. | `createApp` |
| A pilot is bounded | A cap on grants per process, a write limit per grant and a hard budget of provider requests. Reader, operator and provider secrets must all differ. | `app.ts`, `budget.ts`, `pilot.ts` |

How to check these properties is covered in [testing and validation](testing-and-validation.md). The tests that assert them are in `test/hosted.test.ts`, `test/http.test.ts`, `test/deals.test.ts`, `test/feedback.test.ts` and `test/reader.test.ts`.
