# From a buying guide to a verified shortlist

**Proposal for Product.ai developers.** Start with a shopper who has already decided what to buy and needs to know which seller can deliver the right item on time. Give them a comparison they can trust even if no store has a verified price.

[Product.ai’s merchant policy](https://product.ai/merchants/) describes commission-funded referrals and separates payment from recommendations. Its [buying guides](https://product.ai/guides/) offer an entry point for comparison. Preserve each guide’s editorial and link policy. A separate comparison page can disclose any compensated links at the point of choice.

## The first growth experiment

1. On a small set of camera guides, offer **Compare current sellers** alongside the existing reading experience. Pass a reviewed public model ID and the guide’s requirements to the comparison page. Let the shopper adjust condition and fulfillment before requesting checks.
2. Show exact matches, the source and the observation time. If stock is credible but price is missing, offer **Check price at seller**. If two sources disagree, show the disagreement. Never turn an unknown into a deal.
3. After the independent comparison has finished, a separate referral service can decorate an eligible seller link. Mark compensated links clearly. Keep nonpaying sellers visible. Commission rates, payout status and merchant marketing bids must stay out of discovery, scoring and ranking.
4. Let a shopper opt in to a restock or price alert for that configuration. Recheck on return. Allow sharing a clean comparison of public product IDs without sending anyone private notes, quotes or location details.

**What to measure.** Randomize eligible guide visits between the existing guide and the guide with a comparison invitation. Measure the share that reaches a useful comparison, then confirmed net commission per eligible visit after reversals. Subtract variable provider and notification costs to evaluate contribution. Compare repeat visits after 30 days. Keep a holdout long enough to account for returns.

A useful comparison has at least two distinct matching offers with current evidence for the requested condition and fulfillment. Count clearly explained no-match outcomes separately. A seller click is an outbound visit. Only an attributed, confirmed sale counts toward revenue. Exclude demo sessions, internal traffic and retries.

**Launch gates.** Run the same cases with commissions enabled and disabled and require identical results and order. Check a sample of seller pages for price errors, stale stock and mismatched variants. Track verification coverage by seller and category, time to first useful result and cost per comparison. Stop rollout for a confirmed private-data disclosure, a ranking change caused by payout, or a systematic price error.

## One workflow for many categories

The [live catalog](../src/shortlist/catalog.ts) is curated. Both [browser discovery](api.md#product-discovery) and the [purchase-case engine](purchase-decisions.md) accept products outside it. A [merchant inventory snapshot](merchant-inventory.md) lets a partner test coverage on its own SKUs before adding a direct integration. Start with the share of exact requests that return current stock, then check a sample against the seller. Track separately how often condition, delivery or warranty still need confirmation.

| Step | Shared behavior | Implementation starting point |
| --- | --- | --- |
| Describe the decision | Ask for use, budget, destination market, deadline, condition and must-haves. Seek clarification only when it changes eligibility. | [Case inputs](../src/engine/schema.ts) |
| Identify candidates | Resolve model, part number and variant. Keep a kit separate from a body, and each used or open-box unit separate from new inventory. | [Shortlist model](../src/shortlist/model.js) |
| Discover sellers | Use Perplexity for leads, with a supported alternative selected explicitly. Prefer authorized feeds or approved seller adapters for actual price and stock. Avoid fetching arbitrary shopper-supplied URLs on the server. | [Offer sources](../src/engine/offers.ts) and [approved checks](../src/shortlist/checks.ts) |
| Verify facts | Attach source, time, market and scope to each observation. Use Axioms for product claims and SimplyCodes for store savings. Uncovered claims stay open. A store promotion needs separate proof of item eligibility. | [Axioms developer tools](https://developers.axioms.ai/) and [seller checks](../src/retailer-snapshots.ts) |
| Compare costs | Separate due today, later credits, fees, warranty, currency and import charges. Check current inventory and any match policy before taking a discount into account. | [Quote assessment](../src/shortlist/quotes.ts) |
| Hand off | Show unresolved questions, remaining risks and seller links. The shopper chooses the seller and completes checkout. | [Reader](../src/reader/shortlist-quotes.js) |

Keep product-specific questions in small category definitions. A camera needs a mount and kit contents. A stage piano needs key count, action, power and warranty region. A laptop needs chip tier, memory, storage, exact SKU and, for an open-box unit, condition and warranty. A new category should supply attributes, identity rules, trusted sources and test examples while reusing price, evidence and checkout logic.

## Next integrations

- **Merchant feeds.** Start with retailers that often produce missing prices. Require SKU, currency, seller region, stock scope, condition, timestamps and expiry. [Product.ai’s store access study](https://product.ai/research/agent-access-study/) explains why reaching a page is an inadequate measure of price accuracy.
- **Publisher and agent distribution.** Pilot an embeddable comparison and a versioned API that share the same decision record. Give partners a stable public product ID, field-level evidence and a clear unknown result. Test usage-based pricing for verified responses only after measuring cost and coverage.
- **Retention and consent.** Store alert consent separately from the comparison. Use short-lived opaque attribution IDs. Never put shopper text, a postal code, a personal identifier, provider credentials or quotes into referral links or analytics. Publish a deletion path and retention period before collecting contact details.

These are proposed experiments. Today the local app supports deliberate checks and a human checkout handoff. In local live mode, each product page's [**Compare sellers** link](shortlist.md#preview-a-live-check) covers the guide link in step 1. [Copy link](shortlist.md#share-a-comparison) covers sharing in step 4 between local copies of the app. Alerts, randomized visits and measurement are not built. The hosted and pilot profiles disable automatic research. Public deployment needs server-side credentials, authorization, abuse controls, per-account spending limits and an agreed privacy policy before live traffic.
