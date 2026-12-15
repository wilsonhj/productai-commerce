# Product.ai Commerce

Help readers check store offers and compare the **price they can actually pay**. A publisher’s recommendation links to the manufacturer’s specs, a SimplyCodes savings check and a private checkout worksheet.

[![Watch the 40-second demo. A delivery deadline changes which of two checkout quotes wins.](docs/media/commerce-tour.png)](docs/media/commerce-tour.mp4)

[Watch the demo](docs/media/commerce-tour.mp4) · [Follow the steps in text](docs/tour.md) · [Explore five sequence diagrams](docs/wiki/README.md) · [API reference](docs/api.md)

## Run it

Use **Node.js 24** and npm. A fresh checkout starts with labeled example data. You need no API key, database or build step.

```sh
git clone https://github.com/wilsonhj/productai-commerce.git
cd productai-commerce
npm ci
npm start
```

Open [the Scarlett 2i2 recommendation](http://127.0.0.1:3000/cards/scarlett-2i2) or [browse both cards](http://127.0.0.1:3000/). Look for **Example data**. Page loads make zero provider calls.

## Try the decision in the video

1. Choose **Check store savings**. One of the two example offers passed its last checkout test. The check covers the store. Confirm that the product qualifies before counting any discount.
2. Choose **Compare buying options**. Scroll to **Compare your checkout quotes**. Enter Example Seller A at **$219** and Example Seller B at **$229**, including tax, shipping and fees. For each, select **Exact item, available at this price**.
3. Choose **Compare quotes**. The result reads `Example Seller A has the lowest confirmed total at $219.00. Example Seller B is $229.00 ($10.00 more).` Change A to **Unavailable by my deadline**. The result reads `Example Seller B is the only confirmed total at $229.00.` followed by `Example Seller A: unavailable by your deadline.` The totals stay in this tab.

Want to explore listings first? On the local comparison page, try **Open-box only, under $120** and select **Find buying options**. The $99 example is an alternative. Verify its model and condition before entering a checkout quote.

## Build with Commerce

| Goal | Start here |
|---|---|
| Publish a recommendation | [Add a card](docs/tour.md#add-a-recommendation) with a sourced claim, a retailer URL and an exact merchant domain. |
| Follow one request | [Trace the store check](docs/wiki/store-check.md) or [trace listing research](docs/wiki/research.md). |
| Change the worksheet | [Check the ranking rules](docs/wiki/quotes.md) and run `node --test test/compare.test.ts`. |
| Evaluate structured purchases | [Explore the offline engine](docs/wiki/engine.md). It runs separately from the browser worksheet. |
| Try a controlled pilot | Read [provider access](docs/provider-access.md), [configuration](docs/configuration.md) and [deployment](docs/deployment.md). |

Local research can use Serper and an optional Claude shortlist. Live store checks use SimplyCodes through the Axioms MCP service. Both require explicit configuration. Hosted and pilot profiles retain the manual worksheet and disable automatic research. The server keeps state in memory and refuses Vercel startup.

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
