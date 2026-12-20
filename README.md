# Product.ai Commerce

Compare listings, check store savings and decide which seller can deliver the right product at the best confirmed price. The browser worksheet keeps quotes in your tab. You decide whether to buy.

[![Play the 40-second Commerce demo. A delivery deadline changes which checkout quote wins.](docs/media/commerce-tour.png)](https://cdn.jsdelivr.net/gh/wilsonhj/productai-commerce@3adf4b3585c63b20118faa0d6b8fae8c6e9839e8/docs/media/commerce-tour.mp4)

[Watch the 40-second demo](https://cdn.jsdelivr.net/gh/wilsonhj/productai-commerce@3adf4b3585c63b20118faa0d6b8fae8c6e9839e8/docs/media/commerce-tour.mp4) · [Download the MP4](https://github.com/wilsonhj/productai-commerce/raw/3adf4b3585c63b20118faa0d6b8fae8c6e9839e8/docs/media/commerce-tour.mp4) · [Read the walkthrough](docs/tour.md#follow-the-demo) · [Developer guides](docs/README.md#start-with-a-task)

## Run it

Use **Node.js 24** and npm. A fresh checkout starts with labeled example data. You need no API key, database or build step.

```sh
git clone https://github.com/wilsonhj/productai-commerce.git
cd productai-commerce
npm ci
npm start
```

1. Open the [Sony a7 V comparison](http://127.0.0.1:3000/cards/sony-a7-v/compare). Check for **Example data**, then choose **Find buying options**.
2. Select **Compare this listing**. Add shipping or tax to see the subtotal change. Example listings stay out of the ranking.
3. To see a buying decision, [try two checkout quotes](docs/tour.md#follow-the-demo). Change a seller’s availability and watch the result update.

![Example Sony a7 V search result with its source, price, condition and Compare this listing button.](docs/media/sony-listings.png)

## Compare a shortlist

Open the [local shortlist](http://127.0.0.1:3000/shortlist). Start with **Cinema camera rig** and check what the FX5 body needs to match the kit. Pin the Nikon ZR and choose **Only differences**. Select a fact to see its source and the next question to ask.

![The shortlist compares an FX5 kit, the body alone and a Nikon ZR against the same audio and lens requirements.](docs/media/shortlist-cameras.png)

Choose **MacBook for AI** to compare builds and open-box units. Add a written quote and check what you would pay today. The local server calculates the comparison on request. A trade-in paid later stays separate. [Try the quote walkthrough](docs/shortlist.md#compare-written-quotes) · [Phone screenshot](docs/media/shortlist-macbooks.png)

## Build with Commerce

Start with [a local API call](docs/tour.md#check-the-api-locally) or [add a recommendation](docs/tour.md#add-a-recommendation). The [developer task table](docs/README.md#start-with-a-task) links to the relevant guides and tests. See [how a request moves through the app](docs/architecture.md#request-lifecycle).

## Research a live purchase

Local live research uses Perplexity Search by default. Axioms checks the recommendation’s claim through its Truth Graph and store savings through SimplyCodes. Each check starts only when you choose it. The providers have separate access requirements and allowances.

Put `PERPLEXITY_API_KEY` and `AXIOMS_API_KEY` in the ignored `.local.env` file. Stop the example server before starting live mode.

```sh
DEALS_MODE=live COMPARISON_MODE=live node --env-file=.local.env src/server.ts
```

Open a recommendation, choose **Compare buying options** and select **Find buying options**. For supported products, **Check retailer pages** reads public prices and stock in the seller’s currency. When a seller omits a price or stock status, follow the link for a manual check.

On the [Nord Electro 7 HP worksheet](http://127.0.0.1:3000/cards/nord-electro-7-hp/compare), compare two listings side by side. The example below shows why the lower sticker price can still leave the buyer with unanswered questions.

<details>
<summary>See the US and European estimates side by side (example data)</summary>

![Example Nord comparison. The US subtotal includes tax. The EUR subtotal still needs destination tax, fees and duty. Neither final USD quote is confirmed.](docs/media/nord-estimates.png)

</details>

Enter estimates in each seller’s currency. For imports, verify US shipping, tax, duty, fees, the dated exchange rate, warranty and regional compatibility. Enter the final USD charge separately and confirm the item and availability. A proposed price match also needs the US seller’s approval.

To compare models, open the [live shortlist](http://127.0.0.1:3000/shortlist). Choose **Sony a7 V**, **United States** and **Shipping**. Select **Preview requests** to see which sellers and providers would receive a request. You can cancel without contacting them. [Follow the live walkthrough](docs/shortlist.md#preview-a-live-check).

<details>
<summary>See the seller check before approval</summary>

![The Sony a7 V preview lists one Perplexity search, two retailer pages and an optional Axioms claim. The shopper can approve once or cancel.](docs/media/shortlist-preview.png)

</details>

[Provider access](docs/provider-access.md) · [Use Serper instead or enable the optional Claude shortlist](docs/configuration.md#comparison_mode)

Hosted and pilot profiles retain the manual worksheet and disable automatic research and claim checks. The server keeps state in memory and refuses Vercel startup.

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
