# Product.ai Commerce

Help readers check store offers and compare the **price they can actually pay**. A publisher’s recommendation links to the manufacturer’s specs, a SimplyCodes savings check and a private checkout worksheet.

[![Watch the 40-second demo. A delivery deadline changes which of two checkout quotes wins.](docs/media/commerce-tour.png)](docs/media/commerce-tour.mp4)

[Watch the demo](docs/media/commerce-tour.mp4) · [Follow the steps in text](docs/tour.md#follow-the-demo) · [API reference](docs/api.md)

## Run it

Use **Node.js 24** and npm. A fresh checkout starts with labeled example data. You need no API key, database or build step.

```sh
git clone https://github.com/wilsonhj/productai-commerce.git
cd productai-commerce
npm ci
npm start
```

Open [the Scarlett 2i2 recommendation](http://127.0.0.1:3000/cards/scarlett-2i2) or [browse the catalog](http://127.0.0.1:3000/). Look for **Example data**. Page loads make zero provider calls.

Try the [Sony a7 V](http://127.0.0.1:3000/cards/sony-a7-v) to compare camera bodies, or open the [Nord Electro 7 HP](http://127.0.0.1:3000/cards/nord-electro-7-hp) to see which costs to include when buying overseas.

## Build with Commerce

[Choose a task in the documentation index](docs/README.md#start-with-a-task) to find the right guide and tests.

## Research a live purchase

Local live research uses Perplexity Search by default. Axioms checks the recommendation’s claim through its Truth Graph and store savings through SimplyCodes. Each check starts only when you choose it. The providers have separate access requirements and allowances.

Put `PERPLEXITY_API_KEY` and `AXIOMS_API_KEY` in the ignored `.local.env` file. Stop the example server before starting live mode.

```sh
DEALS_MODE=live COMPARISON_MODE=live node --env-file=.local.env src/server.ts
```

Open a recommendation, choose **Compare buying options** and select **Find buying options**. For supported products, **Check retailer pages** reads public prices and stock in the seller’s currency. When a seller omits a price or stock status, follow the link for a manual check. Confirm the model, seller, availability and delivered cost at the retailer. Only totals you confirm in the worksheet count toward a decision. You complete any purchase yourself.

[Provider access](docs/provider-access.md) · [Use Serper instead or enable the optional Claude shortlist](docs/configuration.md#comparison_mode)

Hosted and pilot profiles retain the manual worksheet and disable automatic research and claim checks. The server keeps state in memory and refuses Vercel startup.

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
