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

Open [the Scarlett 2i2 recommendation](http://127.0.0.1:3000/cards/scarlett-2i2) or [browse both cards](http://127.0.0.1:3000/). Look for **Example data**. Page loads make zero provider calls.

## Build with Commerce

Pick a task in the [documentation index](docs/README.md#start-with-a-task): compare two checkout totals, add a sourced recommendation, follow a store check or research request, work on the purchase-case library, or rehearse a pilot.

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
