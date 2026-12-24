# Product.ai Commerce documentation

[Run the app](../README.md#run-it) · [Watch the app in action](../README.md#watch-the-app-in-action) · [Architecture](architecture.md)

## Start with a task

With Node.js 24, run `npm ci` from the repository root. Choose a mode and open the [local catalog](http://127.0.0.1:3000/).

- For **live research**, add your [local credentials](configuration.md#local-credentials) to the ignored `.local.env` file and run `npm start`. The server contacts providers only when you request a check.
- For **offline examples**, run `npm run demo` instead. Look for **Example data**. The demo skips both environment files and needs no credentials.

| I want to… | Start here |
|---|---|
| Test the private Commerce plugin for cloud chat or REST | [Start with the offline SDK and comparison](plugin/README.md), then [check host eligibility](plugin/hosts.md) and [verify a candidate](plugin/validation.md) |
| Bring live comparisons to guides and partner apps | [Read the rollout proposal and measurement plan](growth.md) |
| Compare camera configurations and trade-in timing | [Try the shortlist examples](shortlist.md#try-the-two-examples) and [compare written quotes](shortlist.md#compare-written-quotes) |
| Decide which model fits before shopping | [Ask the Product Research Advisor](purchase-decisions.md#choose-a-model-first) and [try it offline](purchase-decisions.md#try-it-offline) |
| Check seller prices and stock for an exact model | [Find supported listings](merchant-inventory.md) and [review the discovery API](api.md#product-discovery) |
| See how a delivery deadline changes the best offer | [Follow the demo](tour.md#follow-the-demo) |
| Estimate shipping on a listing | [Try Compare this listing](tour.md#compare-this-listing) |
| Compare an import with a US price match | [Try the Nord worksheet](tour.md#try-a-different-purchase) |
| Add a photo of an exact model | [Check the source and match the card ID](product-rules.md#add-a-catalog-photo) |
| Add a sourced recommendation | [Edit and verify a card](tour.md#add-a-recommendation) |
| Call the store check from my app | [Run the local API example](tour.md#check-the-api-locally) and [trace the request](architecture.md#a-store-check) |
| Change how the worksheet ranks quotes | [Read the comparison logic](../src/reader/compare.js) and [test the result](../test/compare.test.ts) |
| Work on saved purchase cases | [Explore the separate engine](architecture.md#purchase-cases) and [connect its tools](purchase-decisions.md#connect-the-purchase-case-tools) |
| Rehearse a pilot | [Choose a deployment profile](deployment.md) and [follow the operator runbook](milestone-three/pilot-runbook.md) |

Before making a change, read the [contributor guide](../AGENTS.md) and [product rules](product-rules.md). Use the [module map](architecture.md#module-map) to find the code and [run the offline checks](../README.md#verify-a-change) to verify your work.

## Compare configurations and seller terms

[Follow the shortlist walkthrough](shortlist.md#compare-written-quotes), [inspect the quote API](api.md#post-apishortlistquotes) or [run the ranking regressions](../test/shortlist-quotes.test.ts). The local shortlist submits written terms to the same engine the case pages use.

[Preview a seller check](shortlist.md#preview-a-live-check) or [trace the request through the source](shortlist.md#developer-paths). The [live API](api.md#shortlist-research) separates local previews from approved requests.

## Reference guides for the publisher card

| Guide | Use it to |
|---|---|
| [Demo runbook](demo-runbook.md) | Revisit the original December 6 hackathon pitch. |
| [Testing and validation](testing-and-validation.md) | Run the automated tests, validate a build by hand and sign off a release. |
| [Comparison validation](comparison-validation.md) | Test listing research and estimates in a browser. |
| [Architecture](architecture.md) | Learn the modules, the request lifecycle, the access profiles and the security properties. |
| [API reference](api.md) | Look up a route, a request body, a response field or an error code. |
| [Configuration](configuration.md) | Look up an environment variable, its default and what the server refuses at startup. |
| [Deployment](deployment.md) | Run the card locally, in Docker, behind a TLS proxy, or as a controlled pilot. |
| [Product rules](product-rules.md) | Check what the card promises the shopper, the publisher and the provider. |
| [Purchase decisions](purchase-decisions.md) | Use the buying-options worksheet and the `compare-purchase-options` skill to compare sellers' checkout quotes. |
| [Provider access](provider-access.md) | Configure live search, product claims and store savings. Track usage against provider limits. |
| [Design record](design-record/README.md) | Read the dated plans, contracts and decisions that led here. |

### How the guides fit together

For a change to a shopper action, follow the [request lifecycle](architecture.md#request-lifecycle) and check the expected result in [testing and validation](testing-and-validation.md). For a server change, look up the [settings](configuration.md) for your [deployment profile](deployment.md).

The sections below cover proposals and earlier research.

## Post-hackathon revenue pilots

These three implementation specs are ready for design review. Each pilot can run independently. Start with the paid shopping-assistant integration if an operator will fund a trial. The guide experiment becomes a viable first choice when Product.ai can supply traffic and reconcile settled commissions across both experiment arms.

| Project | First external commitment | Revenue evidence |
|---|---|---|
| [Shopping-assistant verification](superpowers/specs/2026-12-06-shopping-assistant-verification-design.md) | One assistant operator funds a trial in a covered category and supplies evaluation questions. | A paid pilot followed by a production usage agreement with positive contribution. |
| [Compare buying options](superpowers/specs/2026-12-06-guide-buying-options-design.md) | The guide owner approves a placement and the affiliate reporting owner can reconcile both arms. | Incremental settled commission per assigned eligible visitor, with positive contribution after costs. |
| [Agency promotion disputes](superpowers/specs/2026-12-06-agency-promotion-disputes-design.md) | One agency pays for a real case and secures merchant participation. | Payment for repeat casework or monitoring at a price that covers delivery and support. |

## Platform proposal

The [purchase decision engine](superpowers/specs/2026-12-07-purchase-decision-engine-design.md) spec is written for the Axioms.ai platform team. It describes one engine and five surfaces that take a shopper from discovery to a confirmed checkout total, how it uses the Truth Graph and SimplyCodes, and what it would send back to the platform. It needs the platform team's answers to five blocking questions before the contribution work starts.

## Hackathon research and delivery

The [Milestone 3 pilot spec](milestone-three/plan.md) and [field runbook](milestone-three/pilot-runbook.md) cover the December 6 hackathon and the decision to start production work. The [Milestone 1 plan](milestone-one/README.md) and [Milestone 2 results](milestone-two/plan.md) document the earlier releases.

**Decision brief and engineering specifications · November 30, 2026 · Draft for engineering review**

## Investment decision

**Build the publisher savings card first.** Put one card in a buying guide people already read. A reader can inspect the product source, check offers at the named store, and decide whether to continue. A publisher can update one card across every placement. This creates an attributable path from existing buying intent to a completed purchase and gives an editor a reason to keep using the product. The cheapest critical test is whether a real editor will keep the card on a real page when shown the attribution terms.

Take the standalone budget checker as the fallback if a publisher cannot host a pilot. Its calculator can also become an optional interaction in the card. The fit adviser tests the value of product evidence earlier in the journey. Merchant promotion QA tests a recurring revenue line with a different buyer. Build one vertical slice on December 6. The four alternatives have independent MVP definitions so a second team can pick one up later.

| Priority | Application and buyer | Value to Product.ai / SimplyCodes | What could invalidate it |
|---|---|---|---|
| 1 | Publisher savings card · commerce editor | Incremental settled commission through distribution; possible paid editorial workflow | Placement displaces higher-value affiliate links or publisher cannot retain economic attribution |
| 2 | Gift-budget checker · shopper | More useful referral sessions and voluntary checkout feedback | Input friction exceeds the value of the decision, or existing shoppers simply switch surfaces |
| 3 | Earbud fit adviser · shopper and guide editor | More confident qualified referrals, potential licensed guide integrations | Source curation costs exceed incremental margin or few buyers have documentable hard constraints |
| 4 | Promotion QA · merchant ecommerce operations lead | Potential recurring merchant subscription and fewer failed checkouts | Existing QA already catches the issues, or merchants will not pay for independent diagnostics |

This order is a product judgment. It favors distribution, fit to the host's available tools, measurable incremental economics, and a feasible four-hour build. The best technical demonstration is the fit adviser. The most credible test of revenue diversification is merchant QA. Access to actual traffic, merchant systems, revenue reports, a repo and design partners is outstanding. No private business data or authenticated MCP responses informed these specifications.

## Commercial baseline and decision rules

The [SimplyCodes revenue model](https://simplycodes.com/how-we-make-money) explains how affiliate commissions work. The [original hackathon](https://luma.com/j341kku3) described possible commercial arrangements. Confirm payout rates, attribution windows, access to settled sales and syndication rights directly with each partner before estimating revenue.

**Primary commercial measure.** For each randomized eligible group, sum settled commissions net of reversals, subtract publisher/builder shares and incremental serving and support costs, then divide by eligible sessions. Compare treatment to the incumbent experience on the same acquisition channel. Assign the cost to the party that bears it. Keep Product.ai contribution, publisher earnings, and the builder's revenue share in separate ledgers. Report only aggregate effects if the partner cannot supply order-level reconciliation. Clicks and reveal events support funnel diagnosis; use “revenue unavailable” until a network or partner provides settlements.

**Satisfaction measure.** Ask “Did this help you decide?” after success, skip and no-offer journeys. Record yes/no, optional reason, response rate and eligible sessions for each arm. Measure task success and time separately. A shopper who correctly skips an unsuitable purchase can have a successful session. Recruit and observe non-buyers to catch pressure or confusion.

**Illustrative break-even.** Assume 10,000 eligible sessions/month, $4 retained per incremental settled order after partner payouts, and $200 incremental monthly operating cost. Break-even orders = $200 ÷ $4 = 50. Break-even absolute lift = 50 ÷ 10,000 = 0.005, or 0.5 percentage points. Replace these assumptions with observed inputs before investment; include cannibalization and reversals in the comparison. For a subscription, use paid accounts × realized net price less research, integration, support, and infrastructure costs.

**Pilot evidence.** Week one can establish usability, partner interest and technical fit. Start with five observed tasks per role, measure a baseline on the existing workflow and log misunderstanding verbatim. For a commercial trial, agree metric definitions, assignment unit, minimum worthwhile effect, power, and settlement lag with the partner before launch. Ramp only if contribution improves with meaningful uncertainty accounted for and customer satisfaction stays within an agreed non-inferiority margin. A short usability pilot cannot settle that question.

## How to use the package

The architecture specification contains capability boundaries, integration contracts, data ownership, failure handling and delivery gates. Each application specification has its own UI, implementation tasks, dependencies, acceptance criteria, pilot, and production milestones. The handoff defines where two engineering teams can work independently. The documents specify proposed products; they do not describe deployed code.

1. Read `platform/research-and-architecture.md` and `applications/01-publisher-card.md` for the recommended build.
2. Choose the alternative most suited to existing access in `applications/02-budget-checker.md`, `03-fit-adviser.md`, or `04-promotion-qa.md`.
3. Use `platform/delivery-handoff.md` to align on the contract before opening implementation branches in this repository.
