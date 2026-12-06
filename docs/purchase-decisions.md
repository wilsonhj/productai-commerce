# Guided purchase decisions

The purchase adviser is a repository-local Codex skill. Open this checkout in Codex and ask, “Use $compare-purchase-options to compare these MacBook offers.” Paste retailer links, cart line items or an existing research summary, along with the date and location relevant to the purchase. The first release works with evidence the shopper can obtain today. The publisher card still makes its existing one-store lookup only when the shopper asks.

[Skill instructions](../.agents/skills/compare-purchase-options/SKILL.md) · [Black Friday MacBook example](../.agents/skills/compare-purchase-options/references/macbook-us.md)

## From research to a shopper-facing comparison

Each recommendation now links to **Compare buying options**. Enter checkout totals in USD for two or more sellers, mark each offer’s eligibility and choose whether to include extra protection. The worksheet ranks confirmed totals and identifies missing inputs. All entries stay in the browser for the current page. Prices and stock need shopper confirmation.

Further improvements could expand this manual comparison:

1. **Confirm the configuration once.** Show the matched manufacturer part number, display, chip, memory, storage and condition above the comparison. Ask about pickup area, deadline and required protection only when those affect the decision.
2. **Show a short decision first.** Lead with the lowest confirmed, fulfillable cash total for the selected coverage, the runner-up, the difference and the condition that would reverse their order. When evidence is missing, name the single highest-value check. Let the shopper switch between included coverage and a selected plan.
3. **Make each number inspectable.** Expand a seller row to show the quote time, seller of record, store, delivery or pickup window, line items and the applicable policy. Give near matches, unapproved matches, bundles and gift-card offers their own labels. Offer a refresh for the one seller the shopper is about to choose. Show when the refreshed evidence changes the recommendation.
4. **Keep product fit and commerce evidence distinct.** Axioms Truth Graph can help decide whether PROLED matters to this buyer's workflow. Use category guidance and check a specific product claim against the exact model; retain the qualification, source and date. Inventory, local tax, sale price, match approval and protection-plan terms come from sellers, checkout or plan contracts. [Axioms developer manual](https://developers.axioms.ai/)

## Where an MCP server would help

Start with the skill and user-supplied quotes. Add a read-only MCP service when multiple clients need the same retailer observations. One operation such as `get_offer` would take a product identifier, retailer, store or destination, and fulfillment method. Return the observed identifier, seller, cash price, currency, availability, source and observation time. If access is unavailable, return that status and accept a shopper-supplied quote. Use authorized retailer feeds for refreshes and enforce their own quotas and freshness rules. Never report an availability timestamp newer than the underlying observation.

A second operation such as `compare_quotes` would take normalized offers and coverage requirements and return eligible comparisons, unknown inputs and the break-even difference. Reuse the cents calculation from the skill. Price-match eligibility needs the applicable policy date and retailer approval status. A public product URL on its own supplies neither. No inventory connector, reservation action or hosted MCP service ships with this skill.

**Acceptance case for the first UI.** Give the shopper a Cyber Monday direct Micro Center pickup quote, an eligible direct Apple Education quote, a cheaper marketplace near match and an excluded Best Buy competitor match. The shopper should see the two comparable totals and the cost at which delivery becomes preferable. Change stock to unavailable or remove the tax quote; the former winner must lose its confirmed rank. Switching protection on must surface missing plan quotes and terms.
