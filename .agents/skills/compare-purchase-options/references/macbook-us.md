# Buying a 16-inch PROLED MacBook Pro in the US

## Evidence to bring to the comparison

Use Apple's exact model and configuration as the anchor. Apple describes the 16-inch PROLED model as having a 16.3-inch tandem OLED panel. A listing for a 16-inch Liquid Retina XDR MacBook belongs in an alternative-product comparison even when the chip, RAM and SSD match. [Apple PROLED technical specifications](https://www.apple.com/macbook-pro/proled-xdr-display/specs/) · [Liquid Retina XDR specifications](https://www.apple.com/macbook-pro/liquid-retina-xdr-display/specs/)

Policy observations checked December 6, 2026. For a retrospective purchase, give a receipt, dated ad or policy effective on the transaction date priority over today's page.

| Decision | What to check |
|---|---|
| Best Buy versus Micro Center | Micro Center appears on Best Buy's qualified list. Check the exact model and color, new condition, seller, public pre-tax price and immediate availability. Best Buy excludes competitor offers from the Thursday **before Thanksgiving Day** through the following Cyber Monday, as well as designated Black Friday prices and other restricted offers. During that window keep Micro Center's direct offer in the comparison and exclude the standard competitor-match scenario. A later Best Buy price reduction on its own item has separate terms. [Price-match policy](https://www.bestbuy.com/site/help-topics/price-match-guarantee/pcmcat290300050002.c) · [Qualified competitors](https://www.bestbuy.com/site/price-match-guarantee/qualified-competitors/pcmcat1693426756861.c) |
| Apple Education | Check the shopper's eligibility, exact configuration and actual education checkout. A .edu address alone does not establish eligibility. Compare the education purchase directly; the price may be restricted to a group and Best Buy's standard match requires a public price. Keep any promotional credit separate from cash due. [US eligibility](https://www.apple.com/shop/browse/open/salespolicies/edu) |
| Tax and stock | Apple specifies the ship-to address or the Apple pickup store address for tax. Obtain other sellers' own checkout totals. Micro Center reports that store inventory updates every 15 minutes. Record the selected store and time; ask the shopper to confirm a ready-for-pickup notice before a long drive. Online alternatives need their own seller, destination and arrival estimate. [Apple tax policy](https://www.apple.com/shop/help/payments) · [Micro Center inventory](https://community.microcenter.com/kb/articles/21-is-an-item-in-stock) · [Micro Center pickup](https://www.microcenter.com/site/customer-support/pickup.aspx) |
| Warranty and optional protection | Apple's US limited hardware warranty generally covers manufacturing defects for one year. Micro Center lists multiple plans with different start dates and covered events. Obtain the plan offered for the exact Mac and the actual contract. Compare it with the included warranty and, if offered, AppleCare+. Count each month of overlapping coverage once per event type. A price-match approval for hardware cannot be assumed to cover service plans. [Apple limited warranty](https://www.apple.com/legal/warranty/products/embedded-mac-warranty-us.html) · [Micro Center protection plans](https://www.microcenter.com/site/content/extension_protection_plan.aspx) |

## Worked decision

**Example data.** These are invented US dollar amounts for a Cyber Monday exercise. Assume all three direct sellers quote the same new configuration, the buyer qualifies for education pricing, and each direct offer meets the deadline. Taxes below are hypothetical cart amounts. No historical price, tax rate or stock observation is implied.

| Option | Item | Cart tax | Due with included warranty | With selected extra protection |
|---|---:|---:|---:|---:|
| Micro Center pickup | $2,800 | $252 | $3,052 | $3,268.91 |
| Apple Education delivery | $2,875 | $230 | $3,105 | Awaiting plan quote |
| Best Buy direct | $3,000 | $240 | $3,240 | Awaiting plan quote |
| Best Buy matching the Micro Center ad | | | Excluded by holiday policy | |
| Online marketplace listing | | | Pending seller identity, exact part number and destination tax | |

**Decision.** Micro Center saves $53 versus Apple Education with included coverage. If the pickup trip costs the buyer more than $53 in time and travel, Apple delivery is preferable at these prices. If accidental coverage is required, Micro Center's plan adds $216.91 including incremental tax. Apple Education wins the protected cash comparison if comparable protection adds **less than $163.91** including tax. Obtain its plan quote and compare claim fees and exclusions before recommending a protected winner. If Micro Center sells out, refresh Apple's price and delivery window before switching.

Run the calculation from the repository root. `itemCents` is the item price after confirmed instant discounts. `feesCents`, `shippingCents` and `taxCents` are for the hardware-only order. `planIncrementCents` is the extra checkout amount for adding the plan, including any incremental tax or fees. Enter an explicit zero only for a known zero. A missing component returns a null total. The helper computes arithmetic; the workflow assesses eligibility and ranks the alternatives.

```sh
node .agents/skills/compare-purchase-options/scripts/quote-totals.mjs <<'JSON'
[
  {"name":"Micro Center pickup","itemCents":280000,"shippingCents":0,"feesCents":0,"taxCents":25200,"planIncrementCents":21691},
  {"name":"Apple Education delivery","itemCents":287500,"shippingCents":0,"feesCents":0,"taxCents":23000},
  {"name":"Best Buy direct","itemCents":300000,"shippingCents":0,"feesCents":0,"taxCents":24000}
]
JSON
```
