# Product.ai Commerce

Compare the exact product you want across sellers. Check whether the right model is in stock, spot missing costs and see how much you would pay today. **You decide whether to buy.** Commerce never places an order.

[Run locally](#run-it) · [Watch the demos](#watch-the-app-in-action) · [Developer guides](docs/README.md#start-with-a-task) · [API reference](docs/api.md) · [Sequence diagrams](docs/architecture.md#request-lifecycle)

**Private developer pilot** · [Try the Commerce plugin offline](docs/plugin/README.md) with the TypeScript SDK and compare two example seller observations. Real-chat verification is pending for all four assistants on both deployments.

![Product.ai Commerce homepage with a Nikon Z6 III body and controls to research a model or compare sellers.](docs/media/commerce-home.png)

## Watch the app in action

These captioned demos use **example data**. On a phone, use fullscreen to read the product details. You can also [try the plugin locally](docs/plugin/README.md#try-it-offline).

**Compare MacBooks for AI development** · 21 seconds · Example configurations

Compare three builds, hide matching specs and open the source behind a memory claim. Pin a different baseline to see where a comparable benchmark is still missing.

https://github.com/user-attachments/assets/7b8b6554-1f54-411a-90a4-20b7b2019615

[Download MP4 · 8.3 MB](https://raw.githubusercontent.com/wilsonhj/productai-commerce/444004a684b72f97946ecae19b4bce74d28f6545/docs/media/Commerce-Shortlist.mp4) · [Try the shortlist](docs/shortlist.md#try-the-two-examples)

<details>
<summary><strong>Compare Sony a7 V prices in the US and Japan</strong> · 22 seconds · Example charges</summary>

A $500 price gap narrows to $420 after shipping and card fees. This example sets the remaining charges to zero. Leave unknown charges blank for a real purchase.

https://github.com/user-attachments/assets/f877e1e0-8068-44f7-b210-18f899a924f7

[Download MP4 · 5.6 MB](https://raw.githubusercontent.com/wilsonhj/productai-commerce/444004a684b72f97946ecae19b4bce74d28f6545/docs/media/Commerce-Landed-cost.mp4) · [View the cost breakdown](docs/media/landed-costs.png)

</details>

<details>
<summary><strong>Review seller checks before they run</strong> · 23.5 seconds · Simulated assistant</summary>

Inspect the destinations and request limits, cancel the first plan and approve a fresh one. Reading the results again uses no extra seller checks.

https://github.com/user-attachments/assets/52977e13-21e2-4e59-8fb5-77a25f4f2b2f

[Download MP4 · 5.5 MB](https://raw.githubusercontent.com/wilsonhj/productai-commerce/444004a684b72f97946ecae19b4bce74d28f6545/docs/media/Commerce-Approval.mp4) · [Follow one decision](docs/plugin/README.md#follow-one-decision)

</details>

<details>
<summary><strong>Connect, renew and disconnect Axioms</strong> · 20 seconds · Simulated OAuth</summary>

Follow the provider settings flow using a local test issuer. Disconnecting clears the Commerce workspace and saved credentials. Manage the upstream grant separately in Axioms.

https://github.com/user-attachments/assets/d9bfbae7-9d77-400c-952a-4fadb1190c9c

[Download MP4 · 2.8 MB](https://raw.githubusercontent.com/wilsonhj/productai-commerce/444004a684b72f97946ecae19b4bce74d28f6545/docs/media/Commerce-Axioms-OAuth.mp4) · [Link and disconnect](docs/plugin/README.md#link-and-disconnect)

</details>

<details>
<summary><strong>Follow along with the Nikon Z6 III import example</strong> · 36 seconds</summary>

Compare two camera bodies, pin the Nikon and see how shipping and a card fee change the price difference. This walkthrough uses **example prices and charges**.

https://github.com/user-attachments/assets/b756fef3-adc2-4688-9d88-5a80abf2f741

[Download the MP4 · 4.5 MB](https://raw.githubusercontent.com/wilsonhj/productai-commerce/51f9803ae93354171e0b7b3945d48a56124f62da/docs/media/commerce-preview.mp4) · [View the cost breakdown](docs/media/landed-costs.png)

**Follow along with the example prices**

1. Open **Compare products and check sellers**. In **Camera bodies**, remove the Sony a7 V to compare the Canon EOS R6 Mark III and the Nikon Z6 III. Select **Pin baseline** under the Nikon.
2. Choose **Research any product or model**. Enter **Nikon Z6 III**, **Body only**, **Japan** and **New**. Select **Compare prices across markets** and choose **Enter a price manually** on each side.
3. Enter $2,500 in the US and ¥300,000 in Japan. At an illustrative ¥150 per dollar, the Japanese price converts to $2,000.
4. Add $20 shipping and a 3% card fee ($60). For this example only, choose **Set blank charges to zero**. The import estimate is **$2,080**, or **$420 less**. For a real purchase, leave unknown charges blank and confirm taxes, duties, menu language and warranty coverage.

Use the [live setup](#run-it) to enable `/discover`. Entering prices and a rate by hand makes no provider requests.

</details>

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

Run `npm start` and open `http://127.0.0.1:3000/`. Loading a page makes no provider calls. Requested checks can use your account allowance. Failed lookups stay unavailable. [Configure other providers or modes](docs/configuration.md#local-credentials).

**Want to try it without keys?** Run `npm run demo` instead. Open `http://127.0.0.1:3000/shortlist` for the camera and MacBook examples below. This offline mode labels all examples and skips the live search page.

## Choose a model first

Still deciding what to buy? The Product Research Advisor compares two to five exact models against your must-haves. It cites a source for each deciding fact and says which ones conflict or are missing. In Codex, ask for [`$research-products`](docs/purchase-decisions.md#choose-a-model-first).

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

With live research configured, open `/shortlist` and choose **Camera bodies**. Pin a model to keep it in the first column. Check part numbers and lens mounts before you [preview seller checks](docs/shortlist.md#preview-a-live-check).

![Canon EOS R6 Mark III and Nikon Z6 III camera bodies side by side, with model numbers, mount types and claims to check.](docs/media/shortlist-bodies.png)

[See the phone layout](docs/media/shortlist-bodies-mobile.png) · [Inspect the example import estimate](docs/media/landed-costs.png)

The app includes two [CC0 camera photos](docs/product-rules.md#product-photos). Products without a matching photo keep their names and specifications. The shortlist leaves out stock images for open-box units.

### Try the offline examples

Run `npm run demo` and open `/shortlist`. In [Cinema camera rig](docs/shortlist.md#try-the-two-examples), select **XLR handle missing** to see why the body alone falls short of the audio requirement. Choose **Only differences** to narrow the comparison.

In **MacBook for AI**, [compare 24 GB and 48 GB on mobile](docs/media/shortlist-macbooks.png). Then [try two trade-in quotes](docs/shortlist.md#compare-written-quotes). Both sellers offer $400, but only the immediate credit reduces today’s payment.

![Two example seller quotes with the same total. Store A needs $1,701.25 today and Store B needs $2,101.25 before a later credit.](docs/media/shortlist-checkout.png)

## Build with Commerce

Start with [a local API call](docs/tour.md#check-the-api-locally), [add a product recommendation](docs/tour.md#add-a-recommendation) or [connect a seller inventory feed](docs/merchant-inventory.md). The [developer task table](docs/README.md#start-with-a-task) links each change to the relevant code and tests.

- [Trace a request](docs/architecture.md#module-map) from the TypeScript server through the provider adapters to the browser.
- [Explore the discovery API](docs/api.md#product-discovery) and [shortlist research](docs/api.md#shortlist-research) to build a comparison into your own app.
- [Review privacy rules](docs/product-rules.md#what-is-kept-private) before handling real quotes. The worksheet keeps edits in the tab. The shortlist sends quotes to the local server when you compare them.

### Purchase-case server (local only)

[Connect the MCP server](docs/purchase-decisions.md#connect-the-purchase-case-tools) to Codex or Claude Code to compare written quotes, see why an offer is on hold and prepare a checkout brief. Start Node directly from the repository root so the client receives only protocol messages.

```sh
node --env-file-if-exists=.env --env-file-if-exists=.local.env src/engine/stdio.ts
```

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
