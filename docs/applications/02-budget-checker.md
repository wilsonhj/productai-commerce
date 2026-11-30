# 2. Gift-budget checker

**User:** A shopper deciding whether a particular gift fits a spending cap. **Distribution:** An existing SimplyCodes or publisher audience, subject to partnership. **Promise:** See whether the actual checkout total fits and whether trying a code improved the same cart. A clear “save for later” is a valid outcome.

## One-day MVP · one merchant, one gift, two totals

**Design.** Ask for the merchant, spending limit and the current total shown at checkout. Give the shopper an explicit choice of all-in total or subtotal. Start with an immediate budget result. Offer a secondary “Check store savings” action with dated evidence and a reveal link. Preserve the draft when the shopper visits the merchant. On return, accept the revised total and whether the code was tried. The receipt shows the two totals, difference and headroom to budget, followed by “Use original cart” or “Save for later.” Never infer the tax or shipping line from a promo percentage.

**Illustrative demo.** Assume one unchanged cart, USD, a $95 budget and merchant-displayed totals. Before: $90 items + $0 shipping + $7.50 tax = $97.50. After a 15% item discount: $90 − $13.50 + $15 shipping + $6.50 revised tax = $98.00. The code raised the total by $0.50. The original cart exceeded the budget by $2.50. These are example inputs, not a merchant policy or live savings claim. The scenario exposes a decision that a list of percent-off codes cannot answer.

**Implementation.** Next.js client with local expiring draft and pure integer-cent arithmetic. `POST /api/offers/check` calls `get_merchant_codes` or verifies an existing public code. Stable offer tokens bind the result to its merchant and source. Estimated offer calculations require known terms, currency and eligible amount. Missing fees leave only a conditional result. For day one, the shopper can enter both retailer-observed totals manually; permit self-reported outcomes only for a served reference. Display provider refusal and a budget result independently. [MCP tool catalog](https://developers.axioms.ai/tools.json)

**Four-hour allocation.** 45 min for access/fixtures; 75 min for form, receipt and calculator; 65 min for offers, reveal and resume; 55 min for keyboard/mobile and failure tests. One UX engineer and one integration engineer can split the first two tasks.

**Acceptance.** The shipping example produces both exact differences. Negative or mismatched-currency inputs trigger inline correction. Unknown tax leaves the all-in conclusion pending. Provider outage preserves budget math. A shopper can return from reveal without retyping the cap; a double-tap does not record two outcomes. Include tests for no offer, ineligible purchase, stale offer and equal totals. Record one live approved merchant read separately from the illustrative cart.

## One-week post-MVP · see whether it changes decisions

Add per-gift and household caps in a local list, optional actual totals and a short follow-up question. Keep item and cart unchanged when measuring savings. Offer an item-edit path which invalidates the earlier comparison. Add a resume link without sensitive query values. Test with ten shoppers completing 20–30 decisions across three to five stores, including shoppers who skip a purchase. Compare the receipt with a standard offer list. Existing gift-list apps already combine coupons and budgets, so the test should isolate dated offer evidence and all-in comparison. [Example existing product](https://apps.apple.com/us/app/percent-off-gift-list-deals/id1031099577)

**Exit gate.** Target 70% of started decisions completed in 90 seconds, excluding time the shopper chooses to spend at checkout; also report elapsed end-to-end time. Require zero “under budget” conclusions with unknown mandatory fees in the regression set. Track abandoned fields and people who could not interpret “projected.” If revisiting the form is the main failure, test a simpler colocated publisher/retailer placement before adding new tools.

## Six- to twelve-month production roadmap

| Window | Delivery | Test for continuation |
|---|---|---|
| Months 1–2 | Production observability, optional cross-device accounts, deletion, opt-in history; compare audience channels and measure repeat use outside holidays. | Majority of observed pilot shoppers can reach a buy/skip decision unaided; baseline repeat rate established. |
| Months 3–6 | User-initiated cart import for a few supported merchants; isolate merchant adapters, show extracted fields for confirmation, version fixtures per storefront. Revert to manual input if parsing changes. | Accuracy on consented same-cart observations and corrected-field rate; no silent price substitutions. |
| Months 7–12 | Household sharing, opt-in alerts with authorized price feeds, or an embeddable version on existing shopping pages depending on acquisition economics. Add partner settlement reconciliation and cohort holdouts. | Continued lift in helpful decisions and positive incremental net revenue after reversals. Stop alert expansion if current all-in prices cannot be established. |

**Economics and satisfaction.** Test referral margin via the portfolio settlement method. Monitor resolved decisions per eligible session, checkout-confirmed savings and budget adherence among responding buyers. Publish response coverage for each. Evaluate paid acquisition only after retained contribution per acquired shopper covers cost. A free optional budget module in the publisher card can test the same UX at lower distribution cost.
