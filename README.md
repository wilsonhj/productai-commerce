# Product.ai Commerce

**Turn a Product.ai recommendation into a seller comparison.** Commerce checks the exact model, shows where price and stock information came from, and estimates what the shopper would pay at checkout.

[Run locally](#run-it) · [For Product.ai](#why-use-commerce-at-productai) · [MCP, REST and TypeScript](#build-with-commerce) · [Architecture](docs/architecture.md#request-lifecycle)

## Watch the app in action

Select a screenshot to jump to its video. These captioned demos use **example data**.

| [▶ MacBook shortlist · 21s](#compare-macbooks) | [▶ Sony US vs Japan · 22s](#price-a-sony-import) |
| :---: | :---: |
| [![Play the MacBook comparison showing memory, storage and benchmark evidence.](docs/media/demo-shortlist.png)](#compare-macbooks) | [![Play the Sony a7 V import comparison showing dollar and yen prices.](docs/media/demo-landed-cost.png)](#price-a-sony-import) |
| [**▶ Seller approval · 23.5s**](#review-seller-checks) | [**▶ Axioms OAuth · 20s**](#connect-axioms) |
| [![Play the simulated assistant review before checking a seller.](docs/media/demo-approval.png)](#review-seller-checks) | [![Play the simulated Axioms connection, renewal and disconnect.](docs/media/demo-axioms-oauth.png)](#connect-axioms) |

[▶ Nikon walkthrough · 36s](#compare-nikon-quotes) · [All videos and MP4 downloads](#demo-videos) · [Full-size screenshots](#compare-a-shortlist)

## Why use Commerce at Product.ai?

A reader finishes a camera guide and finds a Sony a7 V for **$500 less in Japan**. Is it the same body? Can it ship to the US? In the [worked example](#price-a-sony-import), shipping and card fees narrow the gap to $420. If duty is unknown, Commerce leaves the total open. Readers can see what to check before leaving the guide.

**First integration to try.** Add **Compare sellers** to one Product.ai buying guide. Carry the recommended model into the comparison, let readers choose the condition and market, then link to the seller. Measure how often readers find two matching offers and how much commission each guide visit earns after returns and provider costs. Keep payouts out of ranking. [See the proposed experiment](docs/growth.md#the-first-growth-experiment).

### How it works

1. **Identify the item.** Compare model numbers, configurations and condition. Keep new, open-box and bundled offers separate.
2. **Check the evidence.** After approval, Perplexity Search finds leads. Commerce checks supported sellers for dated prices and stock. Through the Axioms MCP server, shoppers can check product claims with Truth Graph and look up store offers with SimplyCodes. A store offer still needs confirmation for the item.
3. **Compare the total.** Add shipping, taxes, duty, fees and trade-in timing. A missing charge stays unknown. The shopper decides whether to continue at the retailer. Commerce never places an order.

![The Product.ai Commerce web app with a Nikon Z6 III and options to research a model or compare sellers.](docs/media/commerce-home.png)

## Run it

Use **Node.js 24** and npm. The local server keeps provider keys out of the browser.

```sh
git clone https://github.com/wilsonhj/productai-commerce.git
cd productai-commerce
npm ci
git check-ignore .local.env
```

Confirm the last command prints `.local.env`. Create that file in the repository root and add your [provider credentials](docs/provider-access.md) as `NAME=value`, one per line. Keep the file private.

| Key | What it enables |
| --- | --- |
| `PERPLEXITY_API_KEY` | Live product discovery with Perplexity Search and price or stock checks at [supported sellers](docs/merchant-inventory.md). Start here to research any model. |
| `AXIOMS_API_KEY` | Product claim checks through Truth Graph and store offers through SimplyCodes. Confirm any discount applies to your cart. |

Run `npm start` and open [the local app](http://127.0.0.1:3000/). Loading a page makes no provider calls. Requested checks can use your account allowance. Failed lookups stay unavailable. [Configure other providers or modes](docs/configuration.md#local-credentials).

**Want to try it without keys?** Run `npm run demo` instead. Open [the shortlist](http://127.0.0.1:3000/shortlist) for the [camera and MacBook examples](#try-the-offline-examples). This offline mode labels all examples and skips the live search page.

## Choose a model first

Still deciding what to buy? The Product Research Advisor compares two to five exact models against your must-haves. It cites a source for each deciding fact and says which ones conflict or are missing. For one product with several uses, such as headphones for coding, flights and calls, it shows where each model wins or falls short. In Codex, ask for [`$research-products`](docs/purchase-decisions.md#choose-a-model-first).

Try its keyboard example offline, with no keys. It lists which models have hammer action and weigh under 30 lb.

```sh
node .agents/skills/research-products/scripts/assess-fit.mjs < test/fixtures/research-products/keyboards.json
```

## Research a live purchase

1. Choose **Research any product or model**. Enter **Sony a7 V**, **Body only**, **New** and **United States**. Leave the part number blank for the US seller checks.
2. Select **Preview search**. Review the search and any supported seller checks before choosing **Approve and search**. A search result alone cannot confirm stock.
3. Select **Use as starting point** to switch to **Japan** and enter part number **ILCE-7M5**. Compare up to three configurations in the same tab. Check the seller’s model, price and fulfillment terms before relying on a listing.

For a delivery deadline, [compare seller quotes](docs/tour.md#follow-the-demo). For a stage piano, [compare an import with a US price match](docs/tour.md#try-a-different-purchase). A proposed match still needs the retailer’s approval.

### Compare prices across markets

On `/discover`, choose **Compare prices across markets**. Select two current in-stock listings or enter your own prices. Use **Get reference rate** for a [dated European Central Bank rate](docs/api.md#reference-rates) or enter your card issuer’s rate. Check the regional edition, language and warranty before treating the items as equivalent.

### Estimate the cost of importing

Enter shipping, taxes, handling, duty and card fees in the [landed-cost worksheet](docs/merchant-inventory.md#estimate-landed-costs). It flags missing costs and shows how much extra expense would erase a price advantage. Enter zero only when a charge is free or already included.

## Compare a shortlist

With live research configured, open `/shortlist` and choose **Camera bodies**. You can also choose **Compare sellers** on a product page to open the seller check for that model. Pin a model to keep it in the first column. Choose **Copy link** to [reopen the same comparison later](docs/shortlist.md#share-a-comparison). Check part numbers and lens mounts before you [preview seller checks](docs/shortlist.md#preview-a-live-check).

![Canon EOS R6 Mark III and Nikon Z6 III camera bodies side by side, with model numbers, mount types and claims to check.](docs/media/shortlist-bodies.png)

[See the phone layout](docs/media/shortlist-bodies-mobile.png) · [Inspect the example import estimate](docs/media/landed-costs.png)

The app includes two [CC0 camera photos](docs/product-rules.md#product-photos). Products without a matching photo keep their names and specifications. The shortlist leaves out stock images for open-box units.

### Try the offline examples

Run `npm run demo` and open `/shortlist`. In [Cinema camera rig](docs/shortlist.md#try-the-two-examples), select **XLR handle missing** to see why the body alone falls short of the audio requirement. Choose **Only differences** to narrow the comparison.

In **MacBook for AI**, [compare 24 GB and 48 GB on mobile](docs/media/shortlist-macbooks.png). Then [try two trade-in quotes](docs/shortlist.md#compare-written-quotes). Both sellers offer $400, but only the immediate credit reduces today’s payment.

![Two example seller quotes with the same total. Store A needs $1,701.25 today and Store B needs $2,101.25 before a later credit.](docs/media/shortlist-checkout.png)

## Build with Commerce

| What you want to build | Start here |
| --- | --- |
| A **Compare sellers** action on a guide | [Add a recommendation](docs/tour.md#add-a-recommendation), [try a local API call](docs/tour.md#check-the-api-locally) and [connect seller inventory](docs/merchant-inventory.md). |
| A comparison in a web app | Use the [discovery API](docs/api.md#product-discovery) to preview a search and [shortlist research](docs/api.md#shortlist-research) to compare the exact configurations. |
| An assistant or backend integration | The [Commerce plugin](docs/plugin/README.md) exposes the same four operations via [MCP, REST v1 and TypeScript](docs/plugin/README.md#follow-one-decision). Preview a check, read approved research, compare options and retrieve a decision brief. |

**Private developer pilot.** Run `node examples/plugin.ts` after `npm ci` to [try the SDK without keys](docs/plugin/README.md#try-it-offline). Live chats in Claude, ChatGPT, Gemini and Grok still require [supervised verification](docs/plugin/validation.md#real-chat-scorecard).

[Developer tasks](docs/README.md#start-with-a-task) · [API reference](docs/api.md) · [Sequence diagrams](docs/architecture.md#request-lifecycle) · [Privacy rules](docs/product-rules.md#what-is-kept-private)

### Purchase-case server (local only)

[Connect the MCP server](docs/purchase-decisions.md#connect-the-purchase-case-tools) to Codex or Claude Code to compare written quotes, see why an offer is on hold and prepare a checkout brief. Start Node directly from the repository root so the client receives only protocol messages.

```sh
node --env-file-if-exists=.env --env-file-if-exists=.local.env src/engine/stdio.ts
```

## Demo videos

Each video has a direct MP4 download. Use fullscreen for small text. [Back to the gallery](#watch-the-app-in-action)

### Compare MacBooks

**21 seconds · Example configurations.** Compare three MacBook Pros for AI development, hide identical specs and open the source behind a memory claim. A missing benchmark stays visible.

https://github.com/user-attachments/assets/7b8b6554-1f54-411a-90a4-20b7b2019615

[Download MP4 · 8.3 MB](https://raw.githubusercontent.com/wilsonhj/productai-commerce/444004a684b72f97946ecae19b4bce74d28f6545/docs/media/Commerce-Shortlist.mp4) · [Try the shortlist](docs/shortlist.md#try-the-two-examples)

### Price a Sony import

**22 seconds · Example charges.** Compare the US and Japanese prices of a Sony a7 V body. See how a dated rate, shipping and card fees change the difference. The example explicitly sets the other charges to zero.

https://github.com/user-attachments/assets/f877e1e0-8068-44f7-b210-18f899a924f7

[Download MP4 · 5.6 MB](https://raw.githubusercontent.com/wilsonhj/productai-commerce/444004a684b72f97946ecae19b4bce74d28f6545/docs/media/Commerce-Landed-cost.mp4) · [View the cost breakdown](docs/media/landed-costs.png)

### Review seller checks

**23.5 seconds · Simulated assistant.** Review what each seller will receive. Cancel once, approve a new request and read the results again without spending another lookup.

https://github.com/user-attachments/assets/52977e13-21e2-4e59-8fb5-77a25f4f2b2f

[Download MP4 · 5.5 MB](https://raw.githubusercontent.com/wilsonhj/productai-commerce/444004a684b72f97946ecae19b4bce74d28f6545/docs/media/Commerce-Approval.mp4) · [Follow one decision](docs/plugin/README.md#follow-one-decision)

### Connect Axioms

**20 seconds · Simulated OAuth.** Connect, renew and disconnect using a local test issuer. Disconnecting clears the Commerce workspace and saved credentials. Manage the upstream grant separately in Axioms.

https://github.com/user-attachments/assets/d9bfbae7-9d77-400c-952a-4fadb1190c9c

[Download MP4 · 2.8 MB](https://raw.githubusercontent.com/wilsonhj/productai-commerce/444004a684b72f97946ecae19b4bce74d28f6545/docs/media/Commerce-Axioms-OAuth.mp4) · [Link and disconnect](docs/plugin/README.md#link-and-disconnect)

### Compare Nikon quotes

**36 seconds · Example data.** Compare camera bodies, pin the Nikon Z6 III and see how shipping and a card fee change the gap between two **example prices and charges**.

https://github.com/user-attachments/assets/b756fef3-adc2-4688-9d88-5a80abf2f741

[Download the MP4 · 4.5 MB](https://raw.githubusercontent.com/wilsonhj/productai-commerce/51f9803ae93354171e0b7b3945d48a56124f62da/docs/media/commerce-preview.mp4) · [View the cost breakdown](docs/media/landed-costs.png)

**Follow along with the example prices**

1. Open **Compare products and check sellers**. In **Camera bodies**, remove the Sony a7 V to compare the Canon EOS R6 Mark III and the Nikon Z6 III. Select **Pin baseline** under the Nikon.
2. Choose **Research any product or model**. Enter **Nikon Z6 III**, **Body only**, **Japan** and **New**. Select **Compare prices across markets** and choose **Enter a price manually** on each side.
3. Enter $2,500 in the US and ¥300,000 in Japan. At an illustrative ¥150 per dollar, the Japanese price converts to $2,000.
4. Add $20 shipping and a 3% card fee ($60). For this example only, choose **Set blank charges to zero**. The import estimate is **$2,080**, or **$420 less**. For a real purchase, leave unknown charges blank and confirm taxes, duties, menu language and warranty coverage.

Use the [live setup](#run-it) to enable `/discover`. Entering prices and a rate by hand makes no provider requests.

[Back to the gallery](#watch-the-app-in-action) · [Run the app](#run-it)

## Verify a change

Run `npm run demo` in one terminal. In another terminal at the repository root, run the offline checks.

```sh
npm run check
npm test
bash scripts/validate-fixture.sh
```

[Contribution guide](AGENTS.md) · [Validation guide](docs/testing-and-validation.md) · [Product strategy](docs/growth.md) · [All documentation](docs/README.md)

This repository is the source of truth for Commerce and the former `productai-publisher-card` project. Open new issues and pull requests here.

## Versioning and releases

Commerce uses [Semantic Versioning](https://semver.org/) for the app, plugin and local purchase-case server. [`package.json`](package.json) supplies the version shown during MCP initialization. The MCP protocol, REST `/v1` and saved data formats have independent versions.

For ordinary pull requests, describe user-visible changes under **Unreleased** in the [changelog](CHANGELOG.md). Leave the version unchanged until a release.

1. Choose the largest change since the last release. Use **patch** for compatible fixes and **minor** for new features. During `0.x`, breaking changes also take a minor bump and need migration notes. Use `1.0.0` to mark a stable public interface. After that, incompatible changes to documented APIs, MCP tools, configuration or saved data require a **major** bump.
2. On a release branch, run `npm version patch --no-git-tag-version`, replacing `patch` with `minor` or `major` as needed. This updates the manifest and both root versions in the lockfile without making a commit or tag.
3. Move the changes to a dated `## X.Y.Z - YYYY-MM-DD` changelog entry and keep an empty **Unreleased** section. Run `npm run check` and `npm test`. Submit both package files and the changelog together for review.
4. After merge and passing CI, a maintainer can create an annotated `vX.Y.Z` tag on the reviewed release commit and push that tag. CI checks the tag against the package version. The package is private and releases do not publish to npm.

## License

Copyright 2026 Hiro J. Wilson. The code is under the [Apache License 2.0](LICENSE). The [notice](NOTICE) lists what the license does not cover, such as the bundled font and the Product.ai, Axioms and SimplyCodes names and data.
