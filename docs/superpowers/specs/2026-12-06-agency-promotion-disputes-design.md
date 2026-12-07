# Agency promotion disputes

**Proposed design · December 6, 2026**

## Decision

Sell an agency a recurring Product.ai service for resolving discrepancies between public promo terms and checkout behavior. Start with a paid manual case. Ordinary reporting stays available under the same review standards and queue rules. Payment confers zero influence over verdicts, ranking, placement, verification marks, visibility, or publication. Confirm that the pilot terms and disclosures fit SimplyCodes’ policy before invoicing. [SimplyCodes commercial policy](https://simplycodes.com/how-we-make-money) · [SimplyCodes issue reporting](https://simplycodes.com/help)

A merchant can report occasional issues directly. StoreCheck Promos already offers cart comparison and a $9.99/month saved-scenario plan. A Shopify-first monitor requires installation before testing demand for cross-party coordination. The repository ships a publisher savings card. This proposal extends the [promotion evidence desk](../../applications/04-promotion-qa.md) and [milestone decision](../../milestone-one/product-decision.md). [StoreCheck Promos listing](https://apps.shopify.com/storecheck-promos)

## Authority and scope

The agency workspace is the tenant. A verified merchant grants named agency access by store, market, evidence scope, environment and expiry. With merchant consent, Product.ai assigns the operator and reviewer and approves the public handoff channel. Enforce active grants, case assignments and roles on every action, plus tenant membership for agency users. Promo cases require an intake agreement. Product.ai’s existing form covers axioms. [Product.ai brand verification](https://product.ai/merchants/verify/)

| Role | Access within the case |
| --- | --- |
| Agency | The lead sees billing. A merchant-authorized operator opens cases for the granted store and can submit evidence, view the case and export its redacted packet. |
| Merchant | The verified owner controls grants, submits its evidence, views and exports its case packet, and can amend its own campaign. |
| Product.ai operator | The assigned operator assembles evidence, records retests and receipts, and sends the approved handoff through the agreed channel. |
| Independent reviewer | The assigned reviewer sees the redacted evidence and can request evidence, decide and verify closure. Billing, evidence edits and exports are outside the role. |
| Listing owner | The named publisher receives the correction text, approved rationale and public references through the agreed channel. It publishes externally and returns the receipt. It has no workspace access. |

Revocation blocks further access, including replay and download links. If the merchant ends agency authorization, return a redacted packet only to the verified merchant under the surviving grant. If the merchant withdraws case consent, stop collection and handoff. The agency receives billing and closure status only.

## One case from intake through closure

1. **Draft → submitted.** Check authority and inventory the public listing URL, captured wording and time, merchant rule and revision, and one scope. Capture market, currency, customer segment, variants, eligibility window, discount stacking and subtotal basis. Limit the first case to a public reusable code with one explicit subtotal or item restriction. Document source, actor, timestamp and expected versus observed result for each check. Label merchant-supplied and test-cart evidence by origin.
2. **Submitted → needs evidence, closed inconclusive, closed no change, or approved awaiting publication.** In the illustrative US/USD case, a listing states a $50 minimum and the merchant rule says $75 before tax and shipping. A $70 eligible cart rejects the code and an $80 cart saves $12. The reviewer needs the dated rule and controlled $74.99 and $75.00 checks with equivalent eligibility and stacking conditions. The former rejects and the latter saves $11.25. A missing scope, timeout or changed rule warrants an evidence request or inconclusive closure. An accurate listing can close without a change, with reasons. Resubmission pins the new evidence revision.
3. **Approved awaiting publication → corrected.** The operator captures revised public wording, canonical URL and observed time, then records a same-scope retest. The reviewer confirms both match the approval. A contradictory retest or material rule change returns to review. A new campaign or substantive change after closure creates a linked follow-up.

A packet can cite an existing public SimplyCodes listing or a dated merchant-verification result supplied under approved terms. Label that evidence with the merchant and observed channels. The scoped cart observation establishes what happened for the disputed campaign. Product.ai keeps this private case record outside the public Truth Graph. The listing owner controls the publication of any independently reviewed correction. [SimplyCodes tool contracts](https://developers.axioms.ai/)

## Case records and private pilot contract

Start with one operator, a restricted case register, versioned packets and signed decisions. If paid demand justifies software, use TypeScript, a private single-instance transactional store and individual sign-in. Case routes have no provider write credentials.

| Route | Contract |
| --- | --- |
| `POST /api/promo-cases` | Accept store, public listing/offer references, campaign occurrence, disputed term and scope. Resolve the tenant and authorization server-side. Return `201` on creation or `200` with the existing active case to an authorized caller. |
| `GET /api/promo-cases/{id}` | Return the authorized case, latest version, scoped timeline and permitted actions. |
| `POST /api/promo-cases/{id}/events` | Append evidence, submission, decision, retest or publication proof with an idempotency key and expected version. |
| `GET /api/promo-cases/{id}/packet` | Export a redacted revision. Check current permissions at download. |

Persist grants, assignments, cases and immutable events with actor, timestamp, evidence references and reasons. Enforce one active case per tenant, normalized store, listing, offer, campaign occurrence, disputed term and scope. Compare versions, append events and update state atomically. Replay authorized identical keys. Return `409` for key reuse with a different payload or stale writes, and `404` across tenants. Record superseded decisions in history. Strip personal details, credentials, cart IDs, private codes and raw payloads before storage. Purge attachments 90 days after closure under agreed terms. Keep the redacted decision trail.

## Pilot terms and measurement

Propose a negotiable $300 total and 10 business days from authorized intake. Charge $100 on delivery of the scoped test plan and $200 on authorized delivery of the evidence packet, retest attempt or blocker, and review and publication status. Include one evidence request and retest cycle. At day 10, close incomplete evidence as inconclusive and approved cases without a verified correction as unpublished or retest pending, as applicable. Close revoked cases immediately. Bill delivered milestones regardless of outcome and cancel or refund undelivered milestones. Document later publication in a linked case with fresh authorization. Agree any additional fee separately.

Include every accepted case in the day-10 resolution rate and mean business days unresolved through day 10. Count verified corrections and supported no-change decisions as resolved. Every other outcome contributes the full 10 days. Compare against historical cases using the same definitions and report counts by outcome.

## Delivery and decision gates

1. **Concierge.** Run one paid case with an authorized merchant and a reviewer independent of the merchant, agency and sales team. Verify a reproducible discrepancy, signed decision and same-scope retest. Exercise inconclusive, revoked and unpublished closures with their billing rules.
2. **Recurring pilot.** Propose $600/month to three agencies for two cases across two authorized stores each. Four staff hours × $60 plus $30 in other variable costs implies $330 contribution before fixed costs. Build private tooling only if two agencies renew at the agreed price, each brings two eligible cases in a month, mean days unresolved drops by 30% with no drop in resolution rate, and realized variable contribution is positive. Test tenant and store isolation, revoked exports, concurrent reviews, deduplication, replay, redaction and zero upstream writes. If paid demand fails, settle open cases under agreed terms.
3. **Optional Shopify adapter.** Proceed only if evidence collection drives repeat labor and a merchant approves one development store. Read via `codeDiscountNodeByCode` with `read_discounts`. Use fresh disposable Storefront carts and supply the entire intended code set to `cartDiscountCodesUpdate`. Inspect applicability, allocations and errors. Leave unsupported shipping, payment and segment conditions inconclusive. Verify boundary, exclusion, timeout and config-change cases. Confine mutations to test carts and stop before order creation. Case tooling never submits reviews, changes offers, or calls `report_code_outcome`. Axioms documents that tool for a shopper’s outcome using a served code. [Shopify Admin query](https://shopify.dev/docs/api/admin-graphql/latest/queries/codeDiscountNodeByCode) · [Shopify Storefront mutation](https://shopify.dev/docs/api/storefront/latest/mutations/cartDiscountCodesUpdate) · [Axioms developer manual](https://developers.axioms.ai/#tools)

To roll back, disable intake and the adapter, revoke credentials, and return redacted packets through still-authorized manual channels. Preserve the restricted decision history. Public amendments go through the listing owner.
