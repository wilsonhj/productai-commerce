# Evidence and shared architecture

## What the Truth Graph can establish

Axioms.ai describes a graph organized around a domain, entity and specific question. Its October inventory was 61,604 indexed statements across 220 categories. Product.ai’s public guide directory on November 30 reported 1,438 verified findings across 23 published categories, with 47 more in research. These counts have different denominators. Estimate coverage by testing the exact decision a shopper faces, in the exact category and SKU, before committing to an integration. The public protocol repository provides a whitepaper and schema useful for understanding the approach. The free indoor-air sample demonstrates pack format. Neither resource establishes production access to the full graph. [Graph inventory](https://axioms.ai/) · [Public coverage](https://product.ai/guides/) · [Protocol repository](https://github.com/Product-AI-Protocol/axiomatic-intelligence) · [Truth Packs](https://axioms.ai/packs/)

Under its published ADP v4.5 method, competing systems research a question independently. Specific claims are traced to opened primary sources, compared, challenged by another provider, then graded. “Forged” describes three or more convergent research runs with source checks. “Probable” reflects narrower agreement. Single-run signals and credible disagreement carry different standings. These grades describe a procedure. They are unsuitable as probabilities of correctness. Records include scope, check date, sources, an explanation of what would change the conclusion, and a recheck schedule. The company describes 12-month, six-month and 90-day windows for stable, seasonal and volatile facts; prices require a live source. [Methods and example record](https://axioms.ai/methods/)

One useful audit is the headphones guide’s discussion of retail price and frequency response. Its cited study concerns measured behavior across a sample of headphones. Extending that finding to “expensive headphones never sound better” would add preferences and performance dimensions the measurement cannot establish. Store the measured property, test population and limitations with the claim. The company also reports an internal older-protocol evaluation in which two judges supported 289 of 366 served statements. That result describes a test set and protocol, and supplies no basis for a user-facing accuracy guarantee. [Headphones guide](https://product.ai/guides/headphones/) · [Original study](https://pubmed.ncbi.nlm.nih.gov/28618798/) · [Evaluation design](https://axioms.ai/methods/) · [Research releases](https://axioms.ai/research/)

**Implementation consequence.** Keep three evidence records distinct. A product claim concerns a property under specified conditions. A merchant verification concerns a code, store, channels and time. A cart observation concerns the actual items, fees and shopper context. A stronger result in one record cannot upgrade the other two. Editorial evidence created by our team carries our own reviewer and source. Only the provider can assign its Truth Graph standing.

## Developer contract at the research cutoff

The host promises free Explorer access to approved builders. The broad Product.ai developer page still describes a waitlist. The more specific Axioms.ai manual and machine-readable catalog specify separate MCP listings over Streamable HTTP with OAuth or bearer credentials. Use the event-approved account to initialize a session, enumerate tools and compare their schemas before the first demo call. The public manual gives a per-account UTC daily limit and burst throttling. Record the actual quota and product tier at onboarding. Ordinary HTTPS REST is described as planned. [Event terms](https://luma.com/j341kku3) · [Product.ai developer page](https://product.ai/developers/) · [Integration manual](https://developers.axioms.ai/) · [Machine contract](https://developers.axioms.ai/tools.json)

| Listing and tool | Supported use | Contract affecting the design |
|---|---|---|
| Deals · `get_merchant_codes` | Offers for a named merchant | Preserve array order. Explorer offers link out to reveal. Offer details and stable references can be missing. Retain provenance and caveats. |
| Deals · `verify_promo_code` | Check an exact public code supplied by a shopper | Map VERIFIED_OK, CONFIDENT_NO, UNTESTED, WITHHELD distinctly. Negative verdict is scoped to the observed channels. Use response metadata for dates, including missing or stale evidence. |
| Deals · `get_merchant_verification` | Merchant-level history | Display tested counts, sample scope and freshness. A success rate for past tests cannot predict an individual cart. |
| Deals · `axioms_resolve_checkout` | Wrap the offer lookup with a destination | Supply merchant. SKU-only unresolved. Price null. The URL points to reveal or store and must survive transport unchanged. |
| Deals · `report_code_outcome` | Write an observed shopper outcome | Original merchant identifier + served non-null code_ref + explicit worked/failed/expired/not_applicable; optional amounts. Keep deduplication and provenance. |
| Truth · `axioms_ground` | Retrieve context for one topic/category | Invite-only scope. Check the returned category match before applying a rule. A public guide is insufficient evidence of endpoint coverage. |
| Truth · `axioms_check` | Grade a textual claim, then poll when necessary | Invite-only scope and documented Builder-or-higher requirement. URL/SKU checks currently report an unbuilt spec index. Preserve graded, pending, failed and budget-deferred envelopes. Preserve each atomic grade, qualifier, condition, recheck and reuse date. |

Deals URL: `https://mcp.axioms.ai/mcp/deals`. Truth URL: `https://mcp.axioms.ai/mcp`. The complete contracts include separate grades for verified, failed check, uncheckable, checked but unsettled and uncovered. Attribute returned data to its provider; render sources and times only when present. Published developer access is invite/approval-based, with general self-service announced for no earlier than December 15. Production display, caching, sublicensing, partner attribution and fees need confirmation under the applicable agreement. For public guides, link to the guide and create original SKU observations from direct sources. Product.ai’s site terms limit commercial copying and aggregation. [Developer manual](https://developers.axioms.ai/) · [Schemas](https://developers.axioms.ai/tools.json) · [Website terms, sections 2–4](https://product.ai/terms/)

## Reference architecture and runtime flow

**Day one.** One Next.js/TypeScript application, server-side MCP client, schema validator, and deterministic decision functions. A request resolves a merchant or loads a hand-reviewed product record. Decision logic runs with user inputs and scoped evidence. The UI shows evidence first and requests offers on a shopper action. Store fixtures separately from live data and label demo mode across the entire screen. Use local drafts for a solo demo and server-published sample cards for a public preview. A model call adds no value on this critical path.

**Pilot.** Add Postgres for first-party editorial or case records, revision history and consented analytics. Build a small worker only for tasks that outlive a request, such as editorial review and outcome retries. Keep commercial settlement inputs in a restricted finance table. Defer a graph database: the client consumes scoped results and source links, and has no requirement to traverse or reproduce the upstream graph.

| Boundary | Input → output | Owner / failure response |
|---|---|---|
| Web or embed | Explicit shopper intent → selection, decision or checkout handoff | UI team. If lookup fails, preserve inputs and the ordinary retailer path. |
| Application service | Validated command → immutable decision version and presentation model | Product team. Portfolio rules use explicit data provenance. |
| MCP adapter | Validated merchant or exact claim → typed evidence or typed failure | Integration team. A token, endpoint and scope belong to one server-side principal. |
| Feedback service | Genuine action linked to a served reference → recorded/queued state | Integration team. Demo, fixture and QA modes cannot emit upstream writes. |
| Evaluation and payments | Product events, separate settlement file → cohort report | Analytics owner. Record join coverage, reversals and reporting lag. |

### Internal interfaces

These proposed HTTP paths belong to our service. Match repository conventions before naming packages or committing a public schema.

- `POST /api/offers/check` accepts a merchant plus one lookup intent and optional public shopper code. The server chooses the tool. Return a request ID, source mode, evidence status, original ordered offers, caveats and allowed destinations. Constrain domains using parsed hostname; strip URL path/query from the merchant lookup and retain an editorial retailer URL separately. The server makes outgoing protocol calls only to configured endpoints.
- `POST /api/outcomes` accepts a short-lived opaque offer token, explicit outcome and optional shopper-supplied totals. Resolve the merchant, principal, source mode and original reference on the server. Associate an idempotency key with the submission. An outbox retries transient failures with capped backoff. Keep uncertain acknowledgment visible. Never synthesize an outcome from click-through.
- `POST /api/decisions` accepts the product-specific inputs. Return decision kind, condition, input provenance and a revision ID. Monetary computations use integer minor units and explicit currency/rounding. Missing amounts propagate as unknown. The evidence engine has no commission or payout fields.
- `GET /c/{slug}` resolves a publisher card’s current published revision. Immutable revision IDs identify experiment exposure and permit rollback. Tenant-scoped editor endpoints create, publish and retract a card. The read model strips internal notes, drafts and credentials.

### Data, access and freshness

| First-party entity | Fields and invariant |
|---|---|
| Source / ClaimRevision | Reviewer, revision, SKU/region/firmware, property, value, scope, evidence URL and usage basis, check time, recheck trigger, stale/retracted state. Preserve correction history. |
| Decision / Placement | Session pseudonym, app and revision, assignment, input provenance, decision and reason. Suppress sensitive input from analytics. |
| OfferAttempt / Outcome | Opaque local ID, operator principal, merchant, provider reference if present, mode, event time and write status. Limit retained fields and TTL to contract and user purpose. |
| Settlement | Partner-reported transaction reference, amount, currency, reversal state and attribution window. Restrict access; deduplicate imports and update reversals. |
| Tenant / Membership | Owner, editor, reviewer, reader; authorize every write and access by tenant. Public cards expose only approved revisions. Test cross-tenant isolation. |

On reads, check MCP-level `isError` even when HTTP succeeds. Treat access pending, insufficient scope, rate limits, merchant misses, stale results and transport errors as different states. For 429 honor Retry-After; stop on access refusals. Bound retries and concurrent calls; collapse simultaneous identical reads within one principal. Where permitted, bound reuse by the provider's measured TTL or claim reuse date. Unmeasured TTL gives no positive cache lifetime. Clear/update affected cards after correction. Use editable, original source links when storage/display rights are unresolved.

### Quality and reliability targets

**Presentation.** Start at a 390px mobile viewport and test at 320px, tablet and desktop. Use plain-language result headings and a single primary action per state. Place issuer, date and cart/merchant scope beside the result. Drawers show details without making them a prerequisite for understanding the verdict. Keep real labels, visible keyboard focus, text plus icon for state, accessible form errors, focus return and live announcements on async updates. Check 200% zoom and 44px touch targets. Test on iOS Safari and desktop keyboard.

**Production baseline, proposed.** Monitor p50/p95 latency, transport success, valid response rate, remaining quota, stale suppressions, missing provenance and outcome acknowledgment. Separate upstream failure from platform uptime. Initial targets: 99.9% monthly availability for our owned decision page and p95 <2.5s for a successful warm offer lookup, subject to measuring the provider. Stop waiting after a bounded timeout and retain the underlying shopping task. Rotate scoped credentials, redact raw codes and URL queries from logs, isolate tenants, apply per-user limits, expire drafts, support deletion, test restores and rehearse provider outage and card rollback. Freeze partner distribution if attribution or source isolation fails.

**Verification matrix.** Golden cases cover every grade/verdict, no merchant match, stale/absent dates, empty array, no code reference, reveal-only mode, lost free-shipping threshold, misleading SKU implication, edits after publication and duplicate writes. Test rendering at the normal public entry point. Use separate synthetic, replay and approved-live suites. Replay a fixture offline without sending feedback; do a named-merchant authorized read before claiming live readiness. Revalidate contracts on change, and send unmapped statuses to a neutral unavailable state.
