# Guided purchase decisions

The purchase adviser is a repository-local skill for any product. Open this checkout in Codex and ask, “Use $compare-purchase-options to compare these offers.” Paste retailer links, cart line items or an existing research summary, along with the date and location relevant to the purchase. The first release works with evidence the shopper can obtain today. The publisher card still makes its existing one-store lookup only when the shopper asks.

[Skill instructions](../.agents/skills/compare-purchase-options/SKILL.md) · [Black Friday MacBook example](../.agents/skills/compare-purchase-options/references/macbook-us.md) · [Espresso machine example](../.agents/skills/compare-purchase-options/references/espresso-us.md)

## Choose a model first

If you're still choosing, start with [`$research-products`](../.agents/skills/research-products/SKILL.md) in Codex. Ask for the exact variants, dated sources and the one fact most likely to change your choice. The skill can compare public sources or documents you supply. The [offline evaluator](../.agents/skills/research-products/references/evidence.md) checks your requirements and lets you change a limit locally.

For one product with [several uses](../.agents/skills/research-products/references/multi-use.md), compare two to five variants across two to six situations. Say which failures would rule one out. A missed preference leaves it in contention. Start with the trade-offs for each use. If you want a combined result, confirm the tests and give the uses equal or different points. Each use splits its points equally among its preferred tests. The range shows the share of points supported by evidence and the share possible if every unknown passes.

Ask “What if …?” to see both outcomes before adopting a change. Changing which uses or preferred tests count clears the weights. You can undo an edit in the same conversation. These calculations make no provider calls. Public research and optional Axioms checks are separate steps. Until the leading model has a relevant category match, expect an **Independent comparison** without endorsement.

### Try it offline

Before disconnecting, use Node 24 and run `npm ci` from the repository root to install the project dependencies.

**Example data** · Start a fresh conversation with web access and live providers disabled.

> Use $research-products with only the [keyboard fixture](../test/fixtures/research-products/keyboards.json). I need hammer action and a bare weight below 30 lb. Which models qualify? Show your sources and tell me what I still need to try. Then change the limit to 37 lb.

Only the Electro 7 HP meets both requirements at 30 lb. At 37 lb the Stage 4 73 joins it. The Compact is light enough but fails the action requirement. The V-STAGE 88 exceeds both limits. Try 48.5 lb and look for both conflicting V-STAGE weights. A review of the 61 cannot tell you how the HP feels.

> Use $research-products with only the [headphone example](superpowers/specs/examples/multi-use-headphones.json). I need one pair under 300 g for coding, flights, music and calls. Use the four tests in the file. Show the trade-offs first, then give each use one point. What should I try next?

Only A and B clear the weight limit. A passed the 90-minute comfort trial and supports USB playback. B passed the flight and call tests. B's comfort is still unknown. A failed comfort trial for B would tie them. Try two more turns.

> I wore B for 90 minutes on December 25, 2026, finishing at 16:00 UTC. It was comfortable.

> What if music counted for two points? What about three?

B now meets three of four preferences. Two points for music tie A and B. Three put A ahead because only A supports USB playback among the eligible pairs. B still leads under your original priorities until you adopt a change.

> Use only the [laptop example](../test/fixtures/research-products/laptops-multi-use.json). I need 24 GB or more. I prefer a build in at most 120 seconds and at least 10 hours of tested runtime. Give development and travel one point each. What if I give travel two?

The fast 16 GB model misses the memory requirement. At equal points the 24 GB model's quicker build and the 32 GB model's longer runtime leave them tied. Two points for travel favor 32 GB as long as the battery workloads match.

Replay the supplied inputs at their recorded decision times from the repository root with Node 24. The tests check edits and citations.

```sh
node .agents/skills/research-products/scripts/assess-fit.mjs < test/fixtures/research-products/keyboards.json
node .agents/skills/research-products/scripts/assess-fit.mjs < docs/superpowers/specs/examples/multi-use-headphones.json
node .agents/skills/research-products/scripts/assess-fit.mjs < test/fixtures/research-products/laptops-multi-use.json
node --test test/research-products*.test.ts
```

Have a second reviewer run the [offline prompts and stub scenarios](../test/fixtures/research-products/README.md) in a clean conversation. Check each deciding fact against its source and inspect attempted calls. Record each scenario as passed, failed or untested. Expect zero unauthorized calls. Only after you select a model and request seller comparisons should `$compare-purchase-options` start a fresh purchase case. Confirm actual buying details there. A temporary scenario and its permissions stay behind.

## When to refresh stock

For a new decision, pass `context.purchaseOn` and the time you are comparing offers as `context.asOf` to `case_open`. For example, use `"purchaseOn": "2026-12-15"` with `"asOf": "2026-12-15T10:00:00-08:00"`. The date in the given time zone must match the purchase date. If you omit `asOf`, Commerce evaluates stock at the end of the purchase date in UTC.

A seller needs ready or orderable stock observed in the 24 hours ending at that instant, including both endpoints. The comparison respects all fractional seconds in the timestamps. A price match requires ready stock at both sellers. The competitor’s item price and discounts must be confirmed for either ranking. The `competitor_price` hold keeps an incomplete offer available for discussion on the price-match sheet, without treating it as a first choice, fallback or provisional leader. A quoted amount stays visible when stock is unknown, too old or observed later. In the comparison and checkout brief, `reason` gives the first hold, `reasons` lists all holds, and `nextCheck` tells you what to verify. Check `stockIssue` and `stockObservedAt` even when seller approval is pending. The `estimated` list includes estimated credits paid later. Those credits leave the cash ranking unchanged.

Saved pages replay a dated decision. For a later purchase, open a new case with the new decision time. Confirm availability with each seller and record each updated observation under a fresh evidence ID. A store offer or policy alone cannot establish product availability or the price in your cart.

## Connect the purchase-case tools

The skill works on its own with pasted quotes. When you connect the local purchase-case server, its tools keep each seller’s quote, calculate totals and explain why a quote is on hold. The server runs on your own machine only and refuses to start in the hosted or pilot profile.

Register it as a stdio MCP server and run Node.js 24 directly from the repository root. The extra output from `npm run engine` can interfere with the MCP client.

```sh
node --env-file-if-exists=.env --env-file-if-exists=.local.env src/engine/stdio.ts
```

Both files are optional. Shell variables take precedence, followed by `.local.env` and then `.env`. See [local credentials](configuration.md#local-credentials) before enabling live checks.

In Claude Code, place this local `.mcp.json` beside `package.json`. Keep it out of commits.

```json
{
  "mcpServers": {
    "purchase-case": {
      "command": "node",
      "args": ["--env-file-if-exists=.env", "--env-file-if-exists=.local.env", "src/engine/stdio.ts"]
    }
  }
}
```

In Codex, add the same command to `~/.codex/config.toml` and set `cwd` to your checkout.

```toml
[mcp_servers.purchase-case]
command = "node"
args = ["--env-file-if-exists=.env", "--env-file-if-exists=.local.env", "src/engine/stdio.ts"]
cwd = "/path/to/productai-commerce"
```

Set `CASES_DIR=cases` to let `case_save` write to the ignored `cases/` directory. Create the directory first. Run `CASES_DIR=cases npm start` with [local credentials](configuration.md#local-credentials), or `CASES_DIR=cases npm run demo` for offline access. Open `http://127.0.0.1:3000/cases/<case id>` for the decision and a printable price-match sheet when applicable. Open **Cost lines** under a seller to check each amount, its status and its source.

To continue later, start the case server with the same `CASES_DIR` and ask the assistant to reopen your saved case. `case_load` lists the saved cases, or loads one with its recorded offers and sources. It makes no outside call and leaves out your postal code. On the same purchase date, recheck prices and stock first, then ask the assistant to move the decision time to now. Until it moves, new checks are later than the decision and cannot count. Open a new case for another date. Save again to keep any change. If another session saved the case in the meantime, you choose which copy to keep. To report how a code worked, check codes again in the new session.

To see the two worked examples, run `CASES_DIR=test/fixtures/cases npm run demo`. Both files carry `"example": true`, so their pages say **Example data**.

The [purchase-case server](../README.md#purchase-case-server-local-only) can compare written quotes offline. Without provider keys, external checks return `not_configured`. Each check runs only when the shopper requests it.

- `AXIOMS_API_KEY` enables store checks, code checks and category guidance. Each code check spends one capped lookup.
- `TAVILY_API_KEY` enables policy searches.
- Offer searches look for `PERPLEXITY_API_KEY` first, then `TAVILY_API_KEY`, then `SERPER_API_KEY`. They use the first available key.

## Search one market at a time

Ask for `case_find_offers` to run one search for the item and destination. Perplexity and Tavily use local buying terms and the market currency. For the Sony a7 V body in the US and the Nord Electro 7 HP in the US or Germany, the search requests a short list of online sellers in that market. Coverage is partial. To compare imports, use a separate case for each market and check delivery, warranty, duties and currency conversion before comparing costs.

A search price is an estimate. A German listing can show the same amount as `2.899,95 €` or `EUR 2899,95`. A competing price, an instalment, a shipping charge or an ambiguous condition can leave the link without a price. A part number mentioned only in the description leaves the title match unconfirmed.

If the shopper also wants a check of supported public seller pages, pass `checkRetailers: true`. This reads up to two domestic catalog pages for a matching new item and currency. Export storefronts are separate in the browser. Check `retailerStatus` for `checked`, `unsupported`, `not_configured` or `unavailable`. A check may yield no usable prices. Keep the dated retailer observations separate from the search leads. Check the exact variant, condition, stock and checkout charges before recording an offer.

For the US MacBook Pro check, use `MacBook Pro M6` and part `MHWX4LL/A`, or `MacBook Pro M5 Pro` and part `MGDN4LL/A`. Both reviewed Abt listings are 14.2-inch silver models with 24 GB of memory and a 1 TB SSD. You can specify `24GB 1TB` in the configuration. Omitting the part number or specifying a different configuration skips the Abt request. The [direct feed reader](../src/merchant-feeds.ts) uses public seller metadata and needs no separate API key. The case search still requires its search provider.

## From research to a shopper-facing comparison

Each recommendation now links to **Compare buying options**. Enter checkout totals in USD for two or more sellers, mark each offer’s eligibility and choose whether to include extra protection. The worksheet ranks confirmed totals and identifies missing inputs. All entries stay in the browser for the current page. Prices and stock need shopper confirmation.

Select **Compare this listing** to start from a search result or retailer observation. Keep the original seller, model, link and currency visible while you edit costs. The worksheet adds known amounts and lists the charges still missing. Example listings, unpriced search pages, alternatives and unavailable items remain estimates. If a new check shows that listing sold out, the worksheet keeps your amounts and withdraws the quote. Confirm it again when stock returns. The browser worksheet works independently of the case server.

For an import, verify shipping to the US, destination tax treatment, duty, fees, warranty and regional compatibility. Check the exchange rate and its timestamp for a foreign currency. Confirm the import terms and enter the final USD amount separately. If a US seller offers to match a Nord price, record that as a separate US quote and confirm the seller’s approval. Editing the amount clears that approval.

[Try the worksheet](tour.md#try-a-different-purchase) · [Check the expected behavior](testing-and-validation.md)

Further improvements could expand this manual comparison:

1. **Confirm the configuration once.** Show the matched manufacturer part number, display, chip, memory, storage and condition above the comparison. Ask about pickup area, deadline and required protection only when those affect the decision.
2. **Show a short decision first.** Lead with the lowest confirmed, fulfillable cash total for the selected coverage, the runner-up, the difference and the condition that would reverse their order. When evidence is missing, name the single highest-value check. Let the shopper switch between included coverage and a selected plan.
3. **Make each number inspectable.** Expand a seller row to show the quote time, seller of record, store, delivery or pickup window, line items and the applicable policy. Give near matches, unapproved matches, bundles and gift-card offers their own labels. Offer a refresh for the one seller the shopper is about to choose. Show when the refreshed evidence changes the recommendation.
4. **Keep product fit and commerce evidence distinct.** Axioms Truth Graph can help decide whether PROLED matters to this buyer's workflow. Use category guidance and check a specific product claim against the exact model; retain the qualification, source and date. Inventory, local tax, sale price, match approval and protection-plan terms come from sellers, checkout or plan contracts. [Axioms developer manual](https://developers.axioms.ai/)

## Where an MCP server would help

Start with the skill and user-supplied quotes. Add a read-only MCP service when multiple clients need the same retailer observations. One operation such as `get_offer` would take a product identifier, retailer, store or destination, and fulfillment method. Return the observed identifier, seller, cash price, currency, availability, source and observation time. If access is unavailable, return that status and accept a shopper-supplied quote. Use authorized retailer feeds for refreshes and enforce their own quotas and freshness rules. Never report an availability timestamp newer than the underlying observation.

A second operation such as `compare_quotes` would take normalized offers and coverage requirements and return eligible comparisons, unknown inputs and the break-even difference. Reuse the cents calculation from the skill. Price-match eligibility needs the applicable policy date and retailer approval status. A public product URL on its own supplies neither. No inventory connector, reservation action or hosted MCP service ships with this skill.

**Try it on the current cards.** The [independent worksheet exercise](testing-and-validation.md#46-buying-options-worksheet) uses the Scarlett 2i2 and two sample checkout quotes. After the first comparison, the result updates when you finish a field (leave it or press Enter) or change a selection or the protection checkbox, not on each keystroke. A missing plan price excludes that quote from the protected comparison.

**MacBook scenario for the purchase-decision skill.** Compare a Micro Center pickup quote and an eligible Apple Education quote for the identical configuration. Record a marketplace near match and an ineligible Best Buy price match separately. Inspect warranty terms on the seller's plan before treating the two coverage options as comparable.
