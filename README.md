# Publisher savings card

A publisher card pairs a sourced product recommendation with two shopper actions. **Check store savings** shows store-level SimplyCodes offers and available checkout evidence. **Compare buying options** opens a worksheet for the shopper's own confirmed checkout quotes. On a local server it can also research listings: with example data by default in fixture mode, and with live searches only when `COMPARISON_MODE=live` is set.

The savings panel shows evidence and links to SimplyCodes or the store. The worksheet shows checkout totals in USD and keeps quote inputs in the current page.

## Run it

Use Node 24 (`.nvmrc`). Node runs the TypeScript directly.

```sh
npm ci
npm start
```

Open http://127.0.0.1:3000 and pick a recommendation.

1. Choose **Check store savings** to see a labelled **Example data** answer without contacting SimplyCodes.
2. Choose **Compare buying options**, describe what matters, and choose **Find buying options** to see example listings and retailer evidence.
3. In **Compare your checkout quotes**, enter two seller names and totals, and mark both as confirmed. Choose **Compare quotes** to see the difference.

Set `PORT` to choose another port or use `npm run dev` to restart on changes.

For a live check, read the access guide, set your own `AXIOMS_API_KEY` in an ignored `.env` file, and run `DEALS_MODE=live npm start`. [Provider access](docs/provider-access.md)

## Purchase-case server (local only)

To see a case as a page, start the app with `CASES_DIR=test/fixtures/cases npm start` and open [the case list](http://127.0.0.1:3000/cases); `case_save` writes a case built through the tools to the same directory. [How the pages work](docs/api.md#get-cases)

`node --env-file-if-exists=.env src/engine/stdio.ts` starts an MCP server over stdio for an assistant on your own machine; [register it with your assistant](docs/purchase-decisions.md#connect-the-purchase-case-tools) using that command, because `npm run engine` prints npm's own lines before the protocol output. It keeps purchase cases in memory and offers five tools: `case_open`, `case_record_offer`, `case_check_eligibility`, `case_compare` and `case_checkout_brief`. A comparison ranks only confirmed totals and lists paths that still carry estimated tax or fees in a separate provisional order; a trade-in taken at checkout is reported as the out-of-pocket amount and breaks a tie on cash. Those five make no outside call and place no order, and the server refuses to start in the hosted or pilot profile. A sixth tool, `case_check_stores`, asks SimplyCodes for its store check on up to six named sellers when the shopper asks; it needs your own `AXIOMS_API_KEY`, sends no checkout lookup and stops at the first rate limit. A seventh, `case_find_policy`, runs one web search for a seller's own price-match, returns or warranty page and keeps up to three pages as dated evidence; it needs your own `TAVILY_API_KEY` and is limited to ten searches per run, counting searches that fail. Three more ask the Axioms.ai Truth Graph for category guidance with the same `AXIOMS_API_KEY`: `case_ground_shelf` loads the shelf's pack, `case_consult` asks which trade-offs bear on the decision, and `case_check_claim` grades a claim the shopper brings. `case_consult` and `case_check_claim` first return the exact text they would send, and send it only once that text is approved; text that looks like it carries a personal detail is refused. Laws are category background, not facts about a product, price or stock, and a shelf the provider did not reach by its exact slug gives no laws until the shopper confirms it. `case_find_offers` runs one web search for the case's item across whatever sellers the search returns, limited to ten searches per run. It uses the first search key you set: `PERPLEXITY_API_KEY`, then `TAVILY_API_KEY`, each a general search for seller pages that name the part number, keeping a price only when a page's snippet shows exactly one; then `SERPER_API_KEY`, a shopping search that keeps only listings naming the part number; it returns leads to confirm on each seller's own page, records no path, and never sends the postal code. Two more use the SimplyCodes connection for codes: `case_check_codes` spends one capped checkout lookup for one named seller, only when the shopper asks, and is limited to five per run, counting lookups that fail; `case_report_outcome` reports once what happened when the shopper really tried an offer. Offer links are passed on unchanged and are never stored; code references stay inside the server. [Design](docs/superpowers/specs/2026-12-07-purchase-decision-engine-design.md)

## Review and verify

```sh
npm run check
npm test
```

The tests run offline. With a fixture server running, `scripts/validate-fixture.sh` exercises the HTTP routes.

| If you want to… | Start here |
|---|---|
| Follow the 2.5-minute hackathon demo | [Demo script](docs/demo-runbook.md#track-2--deal-bs-detector--25-minute-pitch) |
| Review the worksheet, including eligibility and protection | [Browser walkthrough](docs/testing-and-validation.md#46-buying-options-worksheet), [comparison tests](test/compare.test.ts) |
| Independently validate or adversarially review automatic research | [Comparison validation guide](docs/comparison-validation.md) |
| Run a guided purchase comparison in Codex | [Purchase-decision guide](docs/purchase-decisions.md), [quote calculator tests](test/purchase-quote-totals.test.ts) |
| Trace a shopper action through the code | [Architecture and shopper flows](docs/architecture.md#shopper-flows) |
| Change a product rule, route or deployment setting | [Contributor guide](AGENTS.md), [documentation index](docs/README.md) |

The offline demo uses example data. [Video](docs/media/publisher-card-demo.mp4) · [Recommendation screenshot](docs/media/recommendation.png) · [Savings evidence screenshot](docs/media/savings-evidence.png) · [Quote comparison screenshot](docs/media/compare-quotes.png)

## Ways to run it

| Profile | Turned on by | Who can open it | Data |
|---|---|---|---|
| Local | nothing (the default) | this machine only | fixture or live |
| Docker preview | the `Dockerfile` | the Docker host only | fixture only |
| Hosted | `PUBLIC_HOST` and `ACCESS_TOKEN` | anyone with the access link | fixture or live |
| Pilot | `PILOT_MODE=1` on top of hosted | guests with the passphrase, up to a grant limit | fixture, or live within a request allowance |

See the environment variables and setup steps for each profile. [Configuration](docs/configuration.md), [deployment](docs/deployment.md)

Keep illustrative offers offline using the local run or the Docker preview. With `VERCEL=1`, the server exits before opening a port.

## Planning and milestone record

The [Milestone 3 external pilot spec](docs/milestone-three/plan.md) and [field runbook](docs/milestone-three/pilot-runbook.md) cover the December 6 hackathon. Earlier work is in the [Milestone 1 scope](docs/milestone-one/README.md) and [Milestone 2 results](docs/milestone-two/plan.md). The [design record](docs/design-record/README.md) holds the copies of these documents as they stood on December 6, 2026.

## Research and implementation specs

- [Post-hackathon revenue pilot specifications](docs/README.md#post-hackathon-revenue-pilots)
- [Product decision and comparison](docs/README.md)
- [Truth Graph research and shared architecture](docs/platform/research-and-architecture.md)
- [Publisher savings card](docs/applications/01-publisher-card.md)
- [Gift-budget checker](docs/applications/02-budget-checker.md)
- [Earbud fit adviser](docs/applications/03-fit-adviser.md)
- [Merchant promotion evidence desk](docs/applications/04-promotion-qa.md)
- [Engineering handoff and acceptance cases](docs/platform/delivery-handoff.md)
- [Interface examples](docs/interaction-examples.html). Open the file locally to interact with the examples.

## Review of the supplied materials

Read the [critical review and first integration milestone](docs/critical-review.md) before implementing the specifications. The [original hackathon research](docs/research/hackathon_research.md) and [supplied agent brief](docs/research/supplied-agent-brief.md) are preserved for provenance. The [contributor guide](AGENTS.md) applies to this checkout.

## Status

This repository holds the publisher savings card and its planning record. The card was developed here, continued in the `productai-publisher-card` repository from revision `d02c0c4`, and merged back with that repository's full history on December 7, 2026. The validation guide records the offline, browser, live and Docker checks. [Testing and validation](docs/testing-and-validation.md)
