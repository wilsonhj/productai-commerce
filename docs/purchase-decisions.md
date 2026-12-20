# Guided purchase decisions

The purchase adviser is a repository-local skill for any product. Open this checkout in Codex and ask, “Use $compare-purchase-options to compare these offers.” Paste retailer links, cart line items or an existing research summary, along with the date and location relevant to the purchase. The first release works with evidence the shopper can obtain today. The publisher card still makes its existing one-store lookup only when the shopper asks.

[Skill instructions](../.agents/skills/compare-purchase-options/SKILL.md) · [Black Friday MacBook example](../.agents/skills/compare-purchase-options/references/macbook-us.md) · [Espresso machine example](../.agents/skills/compare-purchase-options/references/espresso-us.md)

## Connect the purchase-case tools

The skill works on its own with pasted quotes. When the local purchase-case server is connected, the skill keeps the comparison in a purchase case instead: the tools hold each seller's quote, do the arithmetic, and say why a path is not ranked. The server runs on your own machine only and refuses to start in the hosted or pilot profile.

Register it as a stdio MCP server that runs this command from the repository root:

```sh
node --env-file-if-exists=.env src/engine/stdio.ts
```

Use that command, not `npm run engine`: npm prints two lines of its own before the server's output, and an MCP client reads them as malformed messages.

In Claude Code, add a `.mcp.json` beside your checkout's `package.json` (it is your local setting; do not commit it):

```json
{
  "mcpServers": {
    "purchase-case": {
      "command": "node",
      "args": ["--env-file-if-exists=.env", "src/engine/stdio.ts"]
    }
  }
}
```

In Codex, add the same command to `~/.codex/config.toml`, with `cwd` set to your checkout:

```toml
[mcp_servers.purchase-case]
command = "node"
args = ["--env-file-if-exists=.env", "src/engine/stdio.ts"]
cwd = "/path/to/productai-commerce"
```

Set `CASES_DIR=cases` to let `case_save` write to the ignored `cases/` directory. Create the directory first. Run `CASES_DIR=cases npm start` with [local credentials](configuration.md#local-credentials), or `CASES_DIR=cases npm run demo` for offline access. Open `http://127.0.0.1:3000/cases/<case id>` for the decision and a printable price-match sheet when applicable.

To see the two worked examples, run `CASES_DIR=test/fixtures/cases npm run demo`. Both files carry `"example": true`, so their pages say **Example data**.

The stdio command above reads the shell and `.env` only. Keys stored only in `.local.env` apply to the web launcher. With no provider keys, the case tools work offline and every outside tool answers `not_configured`. `AXIOMS_API_KEY` enables store checks, the code check and category guidance; `TAVILY_API_KEY` enables the policy search; The offer search across sellers uses the first of `PERPLEXITY_API_KEY`, `TAVILY_API_KEY` and `SERPER_API_KEY` that is set. Each outside tool runs only when the shopper asks for it, and the code check spends one capped lookup per call. The [README](../README.md#purchase-case-server-local-only) lists the tools and their limits.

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
