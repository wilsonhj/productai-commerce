# Product.ai Commerce

Compare exact products, check seller offers and decide what you would pay at checkout. Commerce shows which requirements a configuration meets, which costs are missing and whether a quote can meet your deadline. **You complete any purchase yourself.**

[Run locally](#run-it) · [Developer guides](docs/README.md#start-with-a-task) · [API reference](docs/api.md) · [Architecture and sequence diagrams](docs/architecture.md#request-lifecycle)

## Watch the app in action

| Compare two sellers | Choose a configuration |
| --- | --- |
| [![Play the seller comparison. A delivery deadline changes the winning quote.](docs/media/commerce-tour.png)](https://cdn.jsdelivr.net/gh/wilsonhj/productai-commerce@3adf4b3585c63b20118faa0d6b8fae8c6e9839e8/docs/media/commerce-tour.mp4) | [![Play the shortlist demo. Check camera audio inputs and compare MacBook trade-in terms.](docs/media/shortlist-tour.png)](https://cdn.jsdelivr.net/gh/wilsonhj/productai-commerce@ecd11d55178e03b594d392b79f2e75ba2882ba08/docs/media/shortlist-tour.mp4) |
| [Watch the worksheet · 40 seconds](https://cdn.jsdelivr.net/gh/wilsonhj/productai-commerce@3adf4b3585c63b20118faa0d6b8fae8c6e9839e8/docs/media/commerce-tour.mp4) | [Watch the shortlist · 40 seconds](https://cdn.jsdelivr.net/gh/wilsonhj/productai-commerce@ecd11d55178e03b594d392b79f2e75ba2882ba08/docs/media/shortlist-tour.mp4) |
| Check store savings and see why a cheaper offer can miss a delivery deadline. | Inspect the difference between a camera body and a kit. See what a $400 trade-in changes at checkout. |
| [Download MP4](https://github.com/wilsonhj/productai-commerce/raw/3adf4b3585c63b20118faa0d6b8fae8c6e9839e8/docs/media/commerce-tour.mp4) · [Text walkthrough](docs/tour.md#follow-the-demo) | [Download MP4](https://github.com/wilsonhj/productai-commerce/raw/ecd11d55178e03b594d392b79f2e75ba2882ba08/docs/media/shortlist-tour.mp4) · [Text walkthrough](docs/shortlist.md#try-the-two-examples) |

Both videos use **Example data**. Each poster opens a captioned MP4 in your browser.

## Run it

Use **Node.js 24** and npm. The examples run locally without credentials, a database or a build step.

```sh
git clone https://github.com/wilsonhj/productai-commerce.git
cd productai-commerce
```

For the shortlist preview, check out [PR #30](https://github.com/wilsonhj/productai-commerce/pull/30) with `gh pr checkout 30` before installing. Skip this step if your checkout already includes `src/shortlist/`.

```sh
npm ci
npm start
```

Open the [local catalog](http://127.0.0.1:3000/) and look for **Example data**. The local links below work while the server is running.

## Compare a shortlist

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

## Research a live purchase

Local live mode uses Perplexity Search for discovery. Axioms checks product claims through Truth Graph and store savings through SimplyCodes. Provider checks use your account allowances. [Check provider access](docs/provider-access.md) before enabling them.

Stop the example server. Put `PERPLEXITY_API_KEY` and `AXIOMS_API_KEY` in the ignored `.local.env` file, then run

```sh
DEALS_MODE=live COMPARISON_MODE=live node --env-file=.local.env src/server.ts
```

Open the [live shortlist](http://127.0.0.1:3000/shortlist) and choose **Sony a7 V**, **United States** and **Shipping**. Select **Preview requests** to inspect the seller pages, searches and optional claim before approving them. [Follow the live walkthrough](docs/shortlist.md#preview-a-live-check).

<details>
<summary>See the request preview before approval</summary>

![Sony a7 V preview with one Perplexity search, two retailer pages and an optional Axioms claim.](docs/media/shortlist-preview.png)

</details>

A matching inventory check pauses the delivery recommendation. If the response is lost, compare again to see the latest decision. Verify the model, stock and final cost with the seller before paying.

[Other provider settings](docs/configuration.md#comparison_mode) · [Data and privacy rules](docs/product-rules.md#what-is-kept-private)

Hosted and pilot profiles keep the manual worksheet and disable automatic research and claim checks. The server keeps state in memory and refuses Vercel startup.

## Purchase-case server (local only)

Want an assistant to compare offers? [Connect the local MCP server](docs/purchase-decisions.md#connect-the-purchase-case-tools) to Codex or Claude Code. Use the Node command directly so your client receives only protocol messages.

```sh
node --env-file-if-exists=.env src/engine/stdio.ts
```

The [purchase-case tools](docs/architecture.md#purchase-cases) can record offers, check eligibility, rank confirmed costs and prepare a checkout brief offline. Searches, claim checks and store lookups require separate credentials and explicit requests. The server places no orders.

To inspect a saved example, stop the web server and run `CASES_DIR=test/fixtures/cases npm start`. Open [the case list](http://127.0.0.1:3000/cases). Use a separate directory such as `CASES_DIR=cases` for your own saved cases.

## Verify a change

From another terminal in the repo, with the default example server running, use these offline checks.

```sh
npm run check
npm test
bash scripts/validate-fixture.sh
```

[Contribution guide](AGENTS.md) · [Product rules](docs/product-rules.md) · [Validation guide](docs/testing-and-validation.md) · [Architecture](docs/architecture.md) · [All documentation and research](docs/README.md)

## Status

**This is the source of truth.** The standalone `productai-publisher-card` repository is deprecated. Its application and history returned here on December 7, 2026 through [#8](https://github.com/wilsonhj/productai-commerce/pull/8) and [#9](https://github.com/wilsonhj/productai-commerce/pull/9). Open new issues and pull requests in Commerce.
