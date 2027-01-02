# Product shortlist

The shortlist compares exact configurations for one buying decision. The comparison model and its two **Example data** scenarios run locally in memory. The camera example compares camera rigs for interviews and documentary work. The MacBook Pro example compares memory, storage and exact builds for local inference and parallel builds. Example specs, part numbers, store-unit records and observation dates describe illustrative data.

## Try the two examples

[Watch the app in action](../README.md#watch-the-app-in-action) · [Compare written quotes](#compare-written-quotes)

With Node.js 24, run `npm ci` and `npm run demo` from the repository root, then open [Product shortlist](http://127.0.0.1:3000/shortlist). You can also choose **Compare camera and MacBook configurations** on the catalog page. The examples require JavaScript and no API key. Reload to start over, or [copy a link](#share-a-comparison) to keep your choices.

1. Choose **Cinema camera rig**. Compare the FX5 kit with the body alone. Select **XLR handle missing** to inspect the example source and date. Choose **Add configurations** to include the PYXIS or FX3A. Pin a different baseline, then select **Only differences**. The selected must-haves still determine fit even when a shared row is hidden.
2. Choose **MacBook for AI**. Compare the 24 GB and 48 GB configurations, then add both open-box units. Each unit has its own condition and warranty evidence. An unresolved benchmark stays unverified. On a narrow screen, use **Compare with baseline** to change the second column. [View the mobile comparison](media/shortlist-macbooks.png).
3. Change the requirements to match the decision. Removing the baseline selects the first remaining configuration. **Clear shortlist** empties just the current example. Choose **Add configurations** to rebuild the list. Saved seller quotes survive both: they stay in this tab, outside every comparison and stock check, and return when you add their configuration again. A new currency, deadline or sellout still withdraws their confirmations. **Delete quote** removes one for good, **Delete kept quotes** removes those of removed configurations, and reloading clears them all. A comparison takes up to 20 quotes, so returning quotes can require a few deletions first.

![Example shortlist showing the Sony FX5 kit, FX5 body and Nikon ZR, with evidence for audio inputs and lens compatibility.](media/shortlist-cameras.png)

These examples do not look up sellers, save a case or place an order. See the [validation checklist](testing-and-validation.md#compare-configurations) and [page access rules](api.md#get-shortlist).

## Share a comparison

Choose **Copy link** above the comparison. Opening the link shows the same products and baseline, with the same requirements turned off and the same **Only differences** setting. On a phone it also keeps the product beside the baseline. Requirements are included because they change which products fit. A live link also keeps the configuration, market and fulfillment chosen under **Check sellers**.

The link holds public catalog IDs and fixed choices. Quotes, a ZIP, selected sources, approvals and check results stay in your tab. Opening a link contacts no provider. The app runs on your own computer, so the link works on a computer that runs it at the same address. Example and live comparisons have separate products, and a link from one does not open in the other.

A link opens the choices as they were when you copied it. Later changes stay in the tab, and reloading returns to the link. If a product or choice is no longer listed, the page shows the rest and says that part of the link is missing. See the [link format](api.md#get-shortlist).

## Compare written quotes

Try the following exercise with **Example data**. In **MacBook for AI**, go to **Seller quotes**, choose the new 24 GB M5 Pro and select **Add quote**. Changing the comparison currency clears exchange rates, approvals and earlier results.

Amounts may be written as a checkout prints them, such as `1950`, `1,950.00` or `$1,950`. A comma separates thousands. Only a quote in euros may use a decimal comma, such as `19,50`, and another currency's symbol is refused.

1. Choose **Store A**, part `EX-M5P-24-1TB`, **Delivery** and **Ready for this method**. Use an observation time within the last hour for the quote and the stock check. Use local time.
2. Enter $1,950 for the item, $151.25 tax and $400 for a trade-in appraisal applied **At checkout**. Enter zero for the remaining amounts. Leave the expiry blank for this example without a promotion. In a real quote, a blank charge remains unknown.
3. Confirm the terms of this example, then select **Save quote** and **Compare quotes**. The cash total is **$2,101.25**. Trading in the old computer leaves **$1,701.25 due today**. Expand **Checkout brief** to see the evidence and print the checklist.
4. Choose **Add quote** again. Use **Store B** with the same part, delivery, stock, dates and amounts. Set the appraisal timing to **Paid later**. Confirm the terms, save and compare again. Both stores have the same cash total. At Store B, you pay **$2,101.25 today** and see $400 under **Credit later**.

[View the two example quotes](media/shortlist-checkout.png). To see what happens when stock is uncertain, edit Store A’s quote, change the stock status to **Online listing only**, save and compare again. The app puts that quote on hold.

**Why a quote can be held.** Check identity, unit, stock and all charges, including required accessories. A pickup quote needs confirmation at that store. A discount or bonus needs a future expiry. A bonus needs a positive appraisal and stacking confirmation. A discount combined with a trade also needs stacking confirmation. For a different currency, supply the rate, its source and date. A cash comparison only ranks quotes for the same configuration. It cannot tell you whether that configuration fits your work.

**Timing and conflicts.** Enter **Needed by** and the seller’s **Promised by** date to compare a delivery or pickup deadline. These are UTC calendar days. An earlier revision or conflicting price from the same store cannot create a saving. A confirmed open-box premium warns you when identical hardware is cheaper new.

**What leaves the tab.** Editing stays local. **Compare quotes** submits the written terms to the local case engine, which keeps no copy. Reloading clears the quotes. The [request contract](api.md#post-apishortlistquotes) lists the fields. The [purchase-case guide](architecture.md#purchase-cases) explains ranking.

## Preview a live check

Stop the demo. Set `PERPLEXITY_API_KEY` in the [ignored local settings file](configuration.md#local-credentials) and add `AXIOMS_API_KEY` for product claims. Run `npm start` with the default Perplexity provider. Return to [the shortlist](http://127.0.0.1:3000/shortlist). **Local research** replaces the examples with six catalog products. Each belongs to a decision about camera bodies, audio interfaces or a stage piano.

**Start from a guide.** In the same live profile, each catalog product page has **Compare sellers**. It opens **Check sellers** with that model selected, its new and open-box configurations added and **Seller quotes** set to it. Change the condition, market or fulfillment, or return to the guide. Opening the link contacts no provider. The [link format](api.md#get-shortlist) holds only public choices.

1. Under **Check sellers**, choose **Sony a7 V · New**, **United States** and **Shipping**. Select Perplexity Search, retailer stock and the optional Axioms product claim. Choose **Preview requests**. No provider has been contacted.
2. Inspect the search terms, seller URLs, SKUs and statement with its manufacturer link. **Cancel** ends the preview. **Approve and check once** authorizes only the displayed work. Changes require another preview. An unused approval expires after two minutes.
3. Compare the dated results with a written quote. Perplexity supplies leads. Axioms checks the product statement. The seller pages supply online stock for matching new items. Enter price, delivery terms, discounts and trade-in terms yourself. The shortlist never reserves stock, submits a cart or pays.
4. Select the corresponding seller when entering a delivery quote. An approved inventory check pauses the matching recommendation and removes its printable brief across open shortlist tabs in the same browser. Tabs exchange public catalog IDs and a temporary check identifier. The quote, ZIP and provider response stay out of those messages. If the response is lost, prior observations stay visible as stale. Select **Compare quotes** again to read the server’s decision.
5. A sellout holds a matching quote even if the in-stock observation has the same timestamp. Confirm fresh stock and terms with the seller before ranking the quote again. A failed check never renews old stock evidence.

![The local Sony request preview shows each destination, the exact claim and the choice to approve or cancel.](media/shortlist-preview.png)

**Coverage.** US targets cover Sony a7 V, Canon EOS R6 Mark III, Nikon Z6 III, Scarlett 2i2, Scarlett Solo and Nord Electro 7 HP. The Nord also has German and UK targets. Markets without reviewed sellers stay manual. For pickup, call the store. Only an optional US pickup policy search can include your ZIP. Open-box searches can find leads, but a live result cannot identify or approve an individual open-box unit. The camera rig and MacBook examples stay offline.

**Limits.** A pending claim needs a new preview to check again. Manufacturer evidence remains available when a claim cannot be verified. The shortlist does not run a separate store-code lookup or advisor. See the [live request contract](api.md#shortlist-research) and [privacy rules](product-rules.md#what-is-kept-private).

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
- [src/shortlist/link.js](../src/shortlist/link.js)
- [src/reader/shortlist.js](../src/reader/shortlist.js)
- [test/shortlist-examples.test.ts](../test/shortlist-examples.test.ts)
- [test/shortlist-model.test.ts](../test/shortlist-model.test.ts)
- [test/shortlist-link.test.ts](../test/shortlist-link.test.ts)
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

<details>
<summary>Preview and approve a live check</summary>

- [src/shortlist/catalog.ts](../src/shortlist/catalog.ts)
- [src/reader/shortlist-live.js](../src/reader/shortlist-live.js)
- [src/server.ts](../src/server.ts)
- [src/app.ts](../src/app.ts)
- [src/shortlist/checks.ts](../src/shortlist/checks.ts)
- [src/shortlist/check-targets.ts](../src/shortlist/check-targets.ts)
- [src/retailer-snapshots.ts](../src/retailer-snapshots.ts)
- [src/retailer-terms.ts](../src/retailer-terms.ts)
- [src/reader/stock.js](../src/reader/stock.js)
- [src/shortlist/stock.ts](../src/shortlist/stock.ts)
- [test/shortlist-checks.test.ts](../test/shortlist-checks.test.ts)
- [test/shortlist-live.test.ts](../test/shortlist-live.test.ts)
- [test/shortlist-stock.test.ts](../test/shortlist-stock.test.ts)
- [test/shortlist-timeout.test.ts](../test/shortlist-timeout.test.ts)
</details>
