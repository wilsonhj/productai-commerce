# Product.ai Commerce

Help readers check store offers and compare the **price they can actually pay**. A publisher’s recommendation links to the manufacturer’s specs, a SimplyCodes savings check and a private checkout worksheet.

[![Watch the 40-second demo. A delivery deadline changes which of two checkout quotes wins.](docs/media/commerce-tour.png)](docs/media/commerce-tour.mp4)

[Watch the demo](docs/media/commerce-tour.mp4) · [Follow the steps in text](docs/tour.md#follow-the-demo) · [API reference](docs/api.md)

## Run it

Use **Node.js 24** and npm. A fresh checkout starts with labeled example data. You need no API key, database or build step.

After starting the server, open the [local shortlist](http://127.0.0.1:3000/shortlist) to compare cinema cameras or MacBooks for AI development. Pin one configuration, choose **Only differences**, then select a fact to see its evidence. These examples stay in your tab. [How the comparison works](docs/shortlist.md)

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

## Purchase-case server (local only)

To see a case as a page, start the app with `CASES_DIR=test/fixtures/cases npm start` and open [the case list](http://127.0.0.1:3000/cases); `case_save` writes a case built through the tools to the same directory. [How the pages work](docs/api.md#get-cases)

`node --env-file-if-exists=.env src/engine/stdio.ts` starts an MCP server over stdio for an assistant on your own machine; [register it with your assistant](docs/purchase-decisions.md#connect-the-purchase-case-tools) using that command, because `npm run engine` prints npm's own lines before the protocol output. It keeps purchase cases in memory and offers five tools: `case_open`, `case_record_offer`, `case_check_eligibility`, `case_compare` and `case_checkout_brief`. A comparison ranks only confirmed totals and lists paths that still carry estimated tax or fees in a separate provisional order; a trade-in taken at checkout is reported as the out-of-pocket amount and breaks a tie on cash. Those five make no outside call and place no order, and the server refuses to start in the hosted or pilot profile. A sixth tool, `case_check_stores`, asks SimplyCodes for its store check on up to six named sellers when the shopper asks; it needs your own `AXIOMS_API_KEY`, sends no checkout lookup and stops at the first rate limit. A seventh, `case_find_policy`, runs one web search for a seller's own price-match, returns or warranty page and keeps up to three pages as dated evidence; it needs your own `TAVILY_API_KEY` and is limited to ten searches per run, counting searches that fail. Three more ask the Axioms.ai Truth Graph for category guidance with the same `AXIOMS_API_KEY`: `case_ground_shelf` loads the shelf's pack, `case_consult` asks which trade-offs bear on the decision, and `case_check_claim` grades a claim the shopper brings. `case_consult` and `case_check_claim` first return the exact text they would send, and send it only once that text is approved; text that looks like it carries a personal detail is refused. Laws are category background, not facts about a product, price or stock, and a shelf the provider did not reach by its exact slug gives no laws until the shopper confirms it. `case_find_offers` runs one web search for the case's item across whatever sellers the search returns, limited to ten searches per run. It uses the first search key you set: `PERPLEXITY_API_KEY`, then `TAVILY_API_KEY`, each a general search for seller pages that name the part number, keeping a price only when a page's snippet shows exactly one; then `SERPER_API_KEY`, a shopping search that keeps only listings naming the part number; it returns leads to confirm on each seller's own page, records no path, and never sends the postal code. Two more use the SimplyCodes connection for codes: `case_check_codes` spends one capped checkout lookup for one named seller, only when the shopper asks, and is limited to five per run, counting lookups that fail; `case_report_outcome` reports once what happened when the shopper really tried an offer. Offer links are passed on unchanged and are never stored. Code references are never returned as a field, though a reveal link can carry one in its address. [Design](docs/superpowers/specs/2026-12-07-purchase-decision-engine-design.md)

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
