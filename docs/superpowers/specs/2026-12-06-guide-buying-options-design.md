# Buying options after a Product.ai guide verdict

**Design for approval · December 6, 2026**

## Pilot and reader experience

Test whether an optional retailer handoff earns incremental settled commission from one first-party guide without weakening trust or reducing use of the existing shopping preview. Ship one US storefront market, one eligible verdict revision, one exact product variant and up to two reviewed retailers. Product.ai controls the guide, verdict publication and deployment. Work offline with fixtures until access and rights are granted.

Keep the wireless-earbuds guide editorial, including “Zero affiliate links” and the existing “Try Product.ai” link to the shopping preview. After a Product.ai-approved verdict, add a plain same-origin “Compare buying options” link in treatment. The separate view requires no login. This keeps the guide’s promise and tests demand from readers who already have a verdict. Inline retailer links would change that promise. Replacing the existing CTA would confound the test with removal of the preview entry point. [Wireless-earbuds guide](https://product.ai/guides/wireless-earbuds/) · [Shopping preview](https://product.ai/shop/?src=guides)

**Example layout**

```text
Guide, after the approved verdict
Compare buying options →

Buying options · [Exact model and variant]
[Approved verdict] · [Evidence and date] · Back to the guide
Product.ai may earn a commission from links marked “Affiliate link.”
Retailer A · View product (Affiliate link)
Retailer B · View product
Price and availability at the retailer.
```

Keep the disclosure above the retailer rows and beside each commissioned link. Sort eligible retailers by display name with ID as tiebreaker. Keep ordinary verified destinations eligible regardless of commercial status. Preserve Product.ai’s published independent verdict and link-disclosure rules. [Product.ai for Merchants](https://product.ai/merchants/)

## Contracts and evidence

- `GET /buying-options/wireless-earbuds/{revision}` reads a server-owned immutable `{id, verdictText, decision, evidenceUrl, checkedAt, expiresAt, model, variant, region}` and approved retailer mappings `{id, region, destination, scope, checkedAt, expiresAt}`. Publish a CTA only for an active, positive revision with a reviewed exact-variant destination in the selected market. Withdrawn, stale, unknown, conditional without established conditions, and negative verdicts have no commerce action. Unknown, expired or disabled routes show a guide return path with zero outbound retailer links. Unassigned or control direct visits receive that same fallback during the experiment.
- Calculate eligibility and sort from the evidence snapshot before the commerce renderer attaches `{href, disclosure}` from the approved commercial mapping. Missing or uncertain status uses the known non-affiliate destination, if available. Any destination must be approved HTTPS. Exclude mismatched bundles, refurbished models, unknown substitutions and unsupported regions. The pilot shows zero prices, stock or savings claims. The first experiment shows retailer destinations only. Keep the SimplyCodes lookup off in both arms for its full duration. A later experiment can use the existing shopper-initiated `POST /api/offers/check` with a server-owned `cardId`, returning dated merchant-level evidence and the original provider links. The checkout resolver returns a null price. [Axioms.ai developer docs](https://developers.axioms.ai/)
- On `productai-commerce` main at `6274679`, reuse host validation and lookup mapping in `src/deals/result.ts`, interfaces in `src/contract.ts`, reader components in `src/reader/` and offline fixtures. `src/app.ts` and `src/cards.ts` provide route and catalog precedents. Treat the current access-token gate and in-memory `src/metrics.ts` as prototype facilities. Use durable assignment and settlement stores with restricted reporting. The separate publisher-card PR #2 supplies comparison worksheet and research precedents. Review it separately before borrowing any worksheet behavior. [Publisher-card PR #2](https://github.com/wilsonhj/productai-publisher-card/pull/2) · [Research and architecture](../../platform/research-and-architecture.md) · [Delivery handoff](../../platform/delivery-handoff.md)

## Assignment and settlement

On the first eligible guide view after consent and a successful first-party cookie round trip, assign the browser 50/50 by keyed hash of the cookie’s random ID and experiment version. Eligibility requires the selected market, an active approved revision and an eligible destination at enrollment in both arms. Persist one assignment per browser and experiment with a unique key. Use a signed, `Secure`, `HttpOnly`, `SameSite=Lax` cookie scoped to the first-party host and pilot duration. Returning visitors stay in arm. Exclude bots, prefetches and unmeasurable readers before assignment. On consent withdrawal, clear the cookie and visitor-level experiment joins, cease tracking and serve the standard guide. Keep anonymous pre-withdrawal aggregate counts if approved and report aggregate withdrawals by arm. Count assigned eligible browsers even when they never click. Limit first-party records to assignment, revision, day, CTA and destination ID. Track existing CTA clicks symmetrically with its href intact. Use private, no-store HTML and avoid fingerprinting, third-party pixels, cross-device joins and free text.

Before enrollment, the Product.ai guide owner identifies the production consent callback and assignment hook. The preview owner confirms how an existing CTA visit inherits assignment. Finance demonstrates an authorized, server-to-server click reference on sample statements, including a return. The reference must resolve within Product.ai to one assigned browser, arm and originating placement. This is a proposed partner capability. Preserve every provider URL and existing attribution tag exactly. Choose one reporting owner per order and deduplicate across Product.ai and SimplyCodes when both report the same credit. Finance verifies comparable coverage for both paths, including the preview, or documents a path's zero revenue. If sample statements contain only arm totals or a material path cannot be reconciled, run a non-monetized usability pilot. If an initially valid feed loses browser attribution during the experiment, stop enrollment and reconcile accrued settlements. Label any remaining arm totals descriptive and the revenue result inconclusive.

Import authorized statements through a restricted batch job. Validate partner, statement period, transaction and adjustment IDs, original transaction reference, timestamp, attribution reference, signed amount in integer cents, currency and payout status. Transactionally upsert by `(partner, transaction ID, adjustment ID)` with revision checks. Identical reimports are no-ops. Quarantine conflicting revisions, orphaned reversals and unsupported currencies. Reconcile file totals, paid amounts, adjustments and unmatched value before publishing aggregates. Keep pending amounts outside realized revenue. Apply late returns and reversals to the original cohort, including after rollback. Delete browser-level joins at the approved settlement retention limit.

## Economics, decision and rollout

For each arm, divide Product.ai’s retained share of signed, settled commission entries by the number of assigned eligible browsers. Apply the agreed attribution and maturation windows and count each payout and reversal once. Compare treatment minus control. Record group cash after payouts to outside parties once, then Product.ai’s retained contractual share after allocations. Subtract incremental serving, support and reconciliation costs from incremental retained revenue for incremental product contribution. Internal transfers cancel in group economics. Keep merchant-wide baskets distinct from confirmed exact-SKU sales.

Proposed scale gates are **$0.01 or more in incremental settled commission retained by Product.ai per assigned eligible browser**, positive incremental Product.ai contribution, a 95% interval excluding zero, and a decline in existing CTA click rate of under **1 percentage point** at the one-sided 95% confidence bound. Before enrollment, require four of five usability participants to correctly identify which links may earn commission and who issued the verdict without prompting. The editorial owner approves that comprehension threshold and repeats the same task after launch to catch disclosure regressions. Finance sizes and time-boxes the test using baseline traffic, revenue variance and payout lag. Estimate the interval by resampling assigned browsers within each arm, including browsers with zero earnings. Apply the pre-agreed missing-data bound to withdrawals and unmatched settlements before deciding. Review after maturity. Treat low traffic, sample imbalance or material unmatched payouts as inconclusive. One kill switch disables enrollment, removes the CTA and serves the guide fallback on the buying route. Trigger it immediately for disclosure, verdict, destination or attribution defects. Continue reconciling accrued settlements.

| Package | Dependency and verification |
|---|---|
| Editorial and partnerships | Approve revision, market, placement, disclosure, URL ownership, sample settlement, baseline, settlement lag and retention. Await Product.ai traffic and partner terms. |
| Fixture handoff | Use the route contract and test revoked verdicts, SKU mismatch, merchant-only and stale responses, outages, byte-identical links, and mobile and keyboard use. |
| Assignment and finance | Given the approved contract, test reload, opt-out, duplicate/concurrent requests, control deep link, unchanged preview CTA, duplicate imports, partial reversals and unmatched rows. |
| Pilot | Requires all preceding checks and written owner approval. Rehearse stop and rollback, then run to the pre-registered readout. |
