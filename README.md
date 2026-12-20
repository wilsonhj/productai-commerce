# Product.ai Commerce

Research a product, compare exact configurations and see what you would owe at checkout. Commerce separates seller listings from confirmed quotes, flags missing costs and checks whether delivery meets your deadline. **You complete any purchase yourself.**

[Run live](#run-it) · [Product strategy](docs/growth.md) · [Developer guides](docs/README.md#start-with-a-task) · [API reference](docs/api.md) · [Architecture and sequence diagrams](docs/architecture.md#request-lifecycle)

![Commerce home with links to research a product, compare models and check sellers.](docs/media/commerce-home.png)

## Watch the app in action

| Compare two sellers | Choose a configuration |
| --- | --- |
| [![Play the seller comparison. A delivery deadline changes the winning quote.](docs/media/commerce-tour.png)](https://cdn.jsdelivr.net/gh/wilsonhj/productai-commerce@3adf4b3585c63b20118faa0d6b8fae8c6e9839e8/docs/media/commerce-tour.mp4) | [![Play the shortlist demo. Check camera audio inputs and compare MacBook trade-in terms.](docs/media/shortlist-tour.png)](https://cdn.jsdelivr.net/gh/wilsonhj/productai-commerce@ecd11d55178e03b594d392b79f2e75ba2882ba08/docs/media/shortlist-tour.mp4) |
| [Watch the worksheet · 40 seconds](https://cdn.jsdelivr.net/gh/wilsonhj/productai-commerce@3adf4b3585c63b20118faa0d6b8fae8c6e9839e8/docs/media/commerce-tour.mp4) | [Watch the shortlist · 40 seconds](https://cdn.jsdelivr.net/gh/wilsonhj/productai-commerce@ecd11d55178e03b594d392b79f2e75ba2882ba08/docs/media/shortlist-tour.mp4) |
| Check store savings and see why a cheaper offer can miss a delivery deadline. | Inspect the difference between a camera body and a kit. See what a $400 trade-in changes at checkout. |
| [Download MP4](https://github.com/wilsonhj/productai-commerce/raw/3adf4b3585c63b20118faa0d6b8fae8c6e9839e8/docs/media/commerce-tour.mp4) · [Text walkthrough](docs/tour.md#follow-the-demo) | [Download MP4](https://github.com/wilsonhj/productai-commerce/raw/ecd11d55178e03b594d392b79f2e75ba2882ba08/docs/media/shortlist-tour.mp4) · [Text walkthrough](docs/shortlist.md#try-the-two-examples) |

Both videos show the earlier layout using **Example data**. Each poster opens a captioned MP4 in your browser.

## Run it

Use Node.js 24 and npm. For the full experience, get [provider access](docs/provider-access.md) for Perplexity Search and Axioms.ai.

```sh
git clone https://github.com/wilsonhj/productai-commerce.git
cd productai-commerce
```

```sh
npm ci
git check-ignore .local.env
```

Confirm Git prints `.local.env`. In that file, set `PERPLEXITY_API_KEY` and `AXIOMS_API_KEY` locally. Keep real keys out of source files, screenshots and issue reports. Then run `npm start` and open the [catalog](http://127.0.0.1:3000/).

| What you want to do | How to start |
| --- | --- |
| Check an exact product with live data | `npm start` uses your [configured providers](docs/configuration.md#local-credentials). A missing key limits the features available. |
| Try the video examples without keys | `npm run demo` starts a local **Example data** session and skips both environment files. |
| Research an item outside the six live cards | Open [Research any product](http://127.0.0.1:3000/discover) or use the [purchase-case tools](#purchase-case-server-local-only). |

Opening the app makes no provider requests. A failed lookup stays unavailable. Without keys or explicit modes, startup explains how to configure live data or run the demo.

## Compare products beyond the catalog

Open [Research any product](http://127.0.0.1:3000/discover) with live research configured. Enter a product such as **MacBook Pro M6**, add part number **MHWX4LL/A** and configuration **24GB 1TB**. Choose **New** and **United States**. With seller checks enabled, the preview lists the search and an Abt page. Approve to see current stock and any usable price. To compare the same memory and storage on the **MacBook Pro M5 Pro**, change the part number to **MGDN4LL/A** and update the product name.

Try **Sony a7 V** with **Body only** and **New** in the US and Japan. Check the language and warranty of the Japanese edition before comparing prices. A seller can confirm stock even when its price is unavailable. The [seller guide](docs/merchant-inventory.md) covers supported listings and how to connect your own inventory.

Select **Use as starting point** to compare a second model or another market. Up to three configurations stay in this tab. Review the linked seller, condition and price before acting. Search results alone cannot confirm inventory or the cost of checkout. [See the discovery API](docs/api.md#product-discovery).

### Compare prices across markets

On [Research any product](http://127.0.0.1:3000/discover), choose a home price and a second price. Use current in-stock seller observations or enter prices yourself. Choose **Get reference rate** for a dated European Central Bank rate or enter your card issuer’s rate. The comparison keeps each original currency visible and flags possible differences in model, condition and regional edition.

For a US and Japan comparison, enter yen per US dollar. The app divides the Japanese price by that number. Check language, warranty and import eligibility before relying on the price difference. [See how the exchange rate works](docs/api.md#reference-rates).

### Estimate the cost of importing

After comparing two prices, fill in shipping, taxes, handling, duty and any card conversion fee. The [landed-cost worksheet](docs/merchant-inventory.md#estimate-landed-costs) flags every missing amount and shows how much extra cost would erase a lower item price. Only use zero for charges you know are free or already included.

<details>
<summary>See an example US and Japan cost comparison</summary>

At an example rate of 150 yen per dollar, a ¥300,000 item costs $2,000. Adding $20 shipping and a 3% card fee brings the estimated cost to $2,080. All other charges in this example are explicitly zero.

![Landed costs for two manual camera prices with an estimated difference of $420.](docs/media/landed-costs.png)

</details>

## Research a live purchase

Local live mode uses Perplexity Search for discovery. Axioms checks product claims through Truth Graph and store savings through SimplyCodes. Provider checks use your account allowances. [Check provider access](docs/provider-access.md) before enabling them.

Open the [live shortlist](http://127.0.0.1:3000/shortlist) and choose **Sony a7 V**, **United States** and **Shipping**. Select **Preview requests** to inspect the seller pages, searches and optional claim before approving them. [Follow the live walkthrough](docs/shortlist.md#preview-a-live-check).

<details>
<summary>See the request preview before approval</summary>

![Sony a7 V preview with one Perplexity search, two retailer pages and an optional Axioms claim.](docs/media/shortlist-preview.png)

</details>

A matching inventory check pauses the delivery recommendation. If the response is lost, compare again to see the latest decision. Verify the model, stock and final cost with the seller before paying.

[Other provider settings](docs/configuration.md#comparison_mode) · [Data and privacy rules](docs/product-rules.md#what-is-kept-private)

Hosted and pilot profiles keep the manual worksheet and disable automatic research and claim checks. The server keeps state in memory and refuses Vercel startup.

## Compare a shortlist

The following camera rig and MacBook exercises use `npm run demo`. The live catalog covers three camera bodies, two audio interfaces and one stage piano.

1. Open the [shortlist](http://127.0.0.1:3000/shortlist) and select **Cinema camera rig**. Select **XLR handle missing** to see why the FX5 body falls short of the audio requirement.
2. Pin the body as your baseline and choose **Only differences**. Compare the kit and the Nikon ZR against the same requirements.
3. Switch to **MacBook for AI**. [Enter a written quote](docs/shortlist.md#compare-written-quotes) and change the trade-in timing from **At checkout** to **Paid later**. Watch **Due today** change while the cash total stays the same.

![Example camera comparison with the FX5 kit, FX5 body and Nikon ZR evaluated for audio inputs and lens compatibility.](docs/media/shortlist-cameras.png)

[Mobile comparison](docs/media/shortlist-macbooks.png) · [Sample checkout brief](docs/media/shortlist-checkout.png)

## Compare sellers for one product

Open the [Sony a7 V worksheet](http://127.0.0.1:3000/cards/sony-a7-v/compare). Choose **Find buying options**, then **Compare this listing**. Add shipping and tax to see the estimated subtotal. Example listings stay out of the ranking. [Try two confirmed quotes](docs/tour.md#follow-the-demo) to see how availability changes the recommendation.

![Sony search result with a dated source, price, condition and Compare this listing button.](docs/media/sony-listings.png)

<details>
<summary>Compare a US price and a European import for the Nord Electro 7 HP</summary>

Open the [Nord worksheet](http://127.0.0.1:3000/cards/nord-electro-7-hp/compare). Record each estimate in the seller’s currency. Check shipping, tax, duty, exchange rates, fees, warranty and regional compatibility. Confirm the final USD charge or a US price match with the seller.

![Example Nord comparison. The US estimate includes tax. The European estimate still needs destination tax, fees and duty.](docs/media/nord-estimates.png)

</details>

## Build with Commerce

The [developer task table](docs/README.md#start-with-a-task) links each change to its guide and tests. Start with [a local API call](docs/tour.md#check-the-api-locally), [add a recommendation](docs/tour.md#add-a-recommendation) or [trace a shortlist comparison](docs/shortlist.md#developer-paths).

The worksheet keeps quotes in the browser tab. The shortlist sends a snapshot to the local server when you select **Compare quotes**. Neither flow places orders. Reloading clears edits.

## Purchase-case server (local only)

Want an assistant to compare offers? [Connect the local MCP server](docs/purchase-decisions.md#connect-the-purchase-case-tools) to Codex or Claude Code. Use the Node command directly so your client receives only protocol messages.

```sh
node --env-file-if-exists=.env --env-file-if-exists=.local.env src/engine/stdio.ts
```

The [purchase-case tools](docs/architecture.md#purchase-cases) can record offers, check eligibility, rank confirmed costs and prepare a checkout brief offline. Searches, claim checks and store lookups require separate credentials and explicit requests. The server places no orders.

For example, ask the connected assistant to research two 14-inch MacBook Pro configurations with 24 GB of memory and 1 TB of storage. Supply the exact part number for each, keep open-box units separate and request an offer search for each case. Ask it to show the evidence before you enter a quote. A search result alone cannot establish stock or a final price. See [how to extend this workflow across categories](docs/growth.md#one-workflow-for-many-categories).

To inspect a saved example, stop the web server and run `CASES_DIR=test/fixtures/cases npm run demo`. Open [the case list](http://127.0.0.1:3000/cases). Use a separate directory such as `CASES_DIR=cases` for your own saved cases.

## Verify a change

From another terminal in the repo, with `npm run demo` running, use these offline checks.

```sh
npm run check
npm test
bash scripts/validate-fixture.sh
```

[Contribution guide](AGENTS.md) · [Product rules](docs/product-rules.md) · [Validation guide](docs/testing-and-validation.md) · [Architecture](docs/architecture.md) · [All documentation and research](docs/README.md)

## Status

**This is the source of truth.** The standalone `productai-publisher-card` repository is deprecated. Its application and history returned here on December 7, 2026 through [#8](https://github.com/wilsonhj/productai-commerce/pull/8) and [#9](https://github.com/wilsonhj/productai-commerce/pull/9). Open new issues and pull requests in Commerce.
