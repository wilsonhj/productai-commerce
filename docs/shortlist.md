# Product shortlist

The shortlist compares exact configurations for one buying decision. The comparison model and its two **Example data** scenarios run locally in memory. The camera example compares camera rigs for interviews and documentary work. The MacBook Pro example compares memory, storage and exact builds for local inference and parallel builds. Example specs, part numbers, store-unit records and observation dates describe illustrative data.

## Try the two examples

Start the local fixture server with `npm ci` and `npm start`, then open [Product shortlist](http://127.0.0.1:3000/shortlist). You can also choose **Compare camera and MacBook configurations** on the catalog page. The examples require JavaScript and no API key. Reload to start over.

1. Choose **Cinema camera rig**. Compare the FX5 kit with the body alone. Select **XLR handle missing** to inspect the example source and date. Choose **Add configurations** to include the PYXIS or FX3A. Pin a different baseline, then select **Only differences**. The selected must-haves still determine fit even when a shared row is hidden.
2. Choose **MacBook for AI**. Compare the two memory capacities, then add both open-box units. Each unit has its own condition and warranty evidence. An unresolved benchmark stays unverified. On a narrow screen, use **Compare with baseline** to change the second column. [View the mobile example](media/shortlist-macbooks.png).
3. Change the requirements to match the decision. Removing the baseline selects the first remaining configuration. **Clear shortlist** empties just the current example. Choose **Add configurations** to rebuild the list.

![Example shortlist showing the Sony FX5 kit, FX5 body and Nikon ZR, with evidence for audio inputs and lens compatibility.](media/shortlist-cameras.png)

These examples do not look up sellers, save a case or place an order. See the [validation checklist](testing-and-validation.md#compare-configurations) and [page access rules](api.md#get-shortlist).

## Compare written quotes

Try the following exercise with **Example data**. In **MacBook for AI**, go to **Seller quotes**, choose the new 24 GB M5 Pro and select **Add quote**. Changing the comparison currency clears exchange rates, approvals and earlier results.

1. Choose **Store A**, part `EX-M5P-24-1TB`, **Delivery** and **Ready for this method**. Use an observation time within the last hour for the quote and the stock check. Use local time.
2. Enter $1,950 for the item, $151.25 tax and $400 for a trade-in appraisal applied **At checkout**. Enter zero for the remaining amounts. Leave the expiry blank for this example without a promotion. In a real quote, a blank charge remains unknown.
3. Confirm the terms of this example, then select **Save quote** and **Compare quotes**. The cash total is **$2,101.25**. Trading in the old computer leaves **$1,701.25 due today**. Expand **Checkout brief** to see the evidence and print the checklist.
4. Edit the quote and change the appraisal to **Paid later**. Verify the terms again and compare. Today’s payment returns to $2,101.25 and the $400 appears under **Credit later**. Replacing the stock status with **Online listing only** puts the quote on hold.

[View the full checkout brief](media/shortlist-checkout.png). These numbers illustrate the calculation. They are unrelated to any current seller offer.

**Why a quote can be held.** Check identity, unit, stock and all charges, including required accessories. A pickup quote needs confirmation at that store. A discount or bonus needs a future expiry. A bonus needs a positive appraisal and stacking confirmation. A discount combined with a trade also needs stacking confirmation. For a different currency, supply the rate, its source and date. A cash comparison only ranks quotes for the same configuration. It cannot tell you whether that configuration fits your work.

**Timing and conflicts.** Enter **Needed by** and the seller’s **Promised by** date to compare a delivery or pickup deadline. These are UTC calendar days. An earlier revision or conflicting price from the same store cannot create a saving. A confirmed open-box premium warns you when identical hardware is cheaper new.

**What leaves the tab.** Editing stays local. **Compare quotes** submits the written terms to the local case engine, which keeps no copy. Reloading clears the quotes. The [request contract](api.md#post-apishortlistquotes) lists the fields. The [purchase-case guide](architecture.md#purchase-cases) explains ranking.

## Identity and evidence

[model.js](../src/shortlist/model.js) holds a versioned decision with an ordered list of candidates, a baseline, and required or optional features. A hardware group identifies an exact configuration by part number, with its included items. A body and a kit have different groups. The same applies to builds with different memory capacities. A new candidate and an open-box candidate can share a hardware group and have distinct case IDs. Another seller of the same new configuration does not create another candidate. Each hardware group can have one unresolved open-box candidate alongside individually identified units. A unit ID is scoped to the seller's store ID, which identifies a specific location across sellers. Two units at that location can share a part number.

The model validates duplicate identities and references within the decision, including which hardware, requirement and baseline candidates exist. It validates nonblank labels and observations and requires a dated source with a time zone for a definitive observation. An absent or unverified observation shows an open question. Case IDs link each candidate to a separate in-memory purchase case during quote comparison. Seller quotes and their financial comparisons belong to the [purchase-case engine](../src/engine/case.ts).

## Comparison

`compareShortlist` puts the baseline first and shows required features before optional ones. An unmet active requirement blocks fit even when other requirements are unverified or optional features are met. With zero active required features, overall fit is unverified. The differences filter matches the visible candidates against the baseline by feature value and status. It leaves all rows visible for a single candidate. Removing a pinned candidate selects the first remaining candidate. Clearing returns an empty comparison and keeps the decision's known configuration groups for later selections.

[examples.js](../src/shortlist/examples.js) lists the scenario titles and default selections. Each scenario's `create()` returns an independent shortlist with its full example candidate palette.

## Developer paths

The [DeepWiki-Open](https://github.com/wilsonhj/deepwiki-open) repository scanner and citation tools map these paths to the code in this checkout. Use the [architecture guide](architecture.md#local-configuration-comparison) to trace the request.

<details>
<summary>Compare exact configurations</summary>

- [src/shortlist/examples.js](../src/shortlist/examples.js)
- [src/shortlist/model.js](../src/shortlist/model.js)
- [src/reader/shortlist.js](../src/reader/shortlist.js)
- [test/shortlist-examples.test.ts](../test/shortlist-examples.test.ts)
- [test/shortlist-model.test.ts](../test/shortlist-model.test.ts)
</details>

<details>
<summary>Assess a written quote</summary>

- [src/reader/shortlist-quotes.js](../src/reader/shortlist-quotes.js)
- [src/app.ts](../src/app.ts)
- [src/shortlist/quotes.ts](../src/shortlist/quotes.ts)
- [src/engine/case.ts](../src/engine/case.ts)
- [src/engine/brief.ts](../src/engine/brief.ts)
- [test/shortlist-http.test.ts](../test/shortlist-http.test.ts)
- [test/shortlist-quotes.test.ts](../test/shortlist-quotes.test.ts)
</details>
