# Buying an espresso machine for delivery, with a protection plan

**Example data.** The sellers, part number and amounts below are invented. They show a purchase that differs from the laptop example in the ways that most often change a comparison: delivery instead of pickup, a discount line, a protection plan the shopper requires, a gift card paid later, an open-box unit and a seller that has sold out. No real price, policy or stock observation is implied.

The shopper wants a new dual-boiler machine, part number ESP-900XL, 120 V, delivered in Washington state on December 15, 2026, and will not buy without accidental-damage cover.

## What each seller's quote becomes

| Seller | Recorded as | Why |
|---|---|---|
| Kitchen A | `direct`, item $1,499.00, discount $150.00, tax $138.95, plan $129.00 | The cart shows the discount as its own line, so it is recorded once as a `discount` and the item stays at the listed price. |
| Maker direct | `direct`, item $1,599.00, shipping $25.00, tax $167.27, plan $99.00, credit $200.00 `later` | The $200 gift card arrives after delivery. It is a `credit` paid later, so it never lowers the total or the amount due at checkout. |
| Big Box matching Kitchen A | `price_match` whose `matches` is the Kitchen A path; item and tax `estimated`; excluded December 10 to 26 | A match is its own path. Its price is an estimate until Big Box approves it, and its policy excludes competitor matches during its holiday sale. |
| Outlet | `direct`, condition `open_box` | The same part number in another condition is an alternative, not the item the shopper asked for. |
| Club | `direct`, stock `sold_out` | A sold-out seller is listed with its observation time and is never a choice. |
| Shop C | `direct`, no plan quote | With protection required, a path without a plan price has no total. The plan line is left out; it is not entered as zero. |

## The decision

With the plan required, two totals are confirmed:

| Choice | Total | Made of |
|---|---:|---|
| First: Kitchen A | $1,616.95 | $1,499.00 − $150.00 + $138.95 tax + $129.00 plan |
| Fallback: Maker direct | $1,890.27 | $1,599.00 + $25.00 shipping + $167.27 tax + $99.00 plan; a $200.00 gift card follows later |

Kitchen A is $273.32 less. Both totals are confirmed, so the difference can be stated. The later gift card would narrow the gap to $73.32 only if the shopper would spend $200 at that seller anyway; say that as a condition, and keep it out of the total.

What is held back, and the check that would change it:

- **Big Box match** is excluded on December 15 by its holiday blackout. After December 26 it still needs confirmation that Kitchen A has the machine ready. Once stock is confirmed, the $1,636.95 total is provisional until Big Box approves the price.
- **Outlet open-box:** $1,357.75, cheaper, but a different condition. Offer it only if the shopper accepts open-box, and compare its warranty first.
- **Club:** sold out when observed.
- **Shop C:** $1,565.16 for the hardware, with no plan quote. A plan priced under $51.79 including tax would put it ahead of Kitchen A. Ask Shop C for its plan price.

If the shopper drops the plan requirement, the order changes: Kitchen A $1,487.95, Shop C $1,565.16, Maker direct $1,791.27.

## The same case as a file

`test/fixtures/cases/espresso-example.json` holds this case, and `test/engine-espresso.test.ts` checks every total above against the engine. With the purchase-case tools connected, `case_open` and one `case_record_offer` per row build it; `case_compare` returns the ranking and the reason each other path is held back.
