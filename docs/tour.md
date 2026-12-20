# From a recommendation to a checkout decision

[All guides](README.md#start-with-a-task) · [Watch the tour](https://cdn.jsdelivr.net/gh/wilsonhj/productai-commerce@3adf4b3585c63b20118faa0d6b8fae8c6e9839e8/docs/media/commerce-tour.mp4) · [Architecture](architecture.md)

With Node.js 24, run `npm ci` and `npm run demo` at the repository root. Open the [local catalog](http://127.0.0.1:3000/) and look for **Example data**. You can follow the captioned 40-second video and try the listing exercise without API keys.

## Follow the demo

Which offer would you choose if the cheaper one arrived too late? Use these invented checkout totals, including all required charges.

| Time | Try it locally | What to look for |
|---|---|---|
| 0:04 | Open the [Scarlett 2i2 recommendation](http://127.0.0.1:3000/cards/scarlett-2i2). | The card explains why two mic preamps matter and links to the manufacturer’s specs. |
| 0:09 | Choose **Check store savings**. | One of two example offers passed its last test. The check covers the store. Your cart may have different terms. |
| 0:15 | Choose **Compare buying options** and scroll to **Compare your checkout quotes**. | Enter `Example Seller A` and `219` in the first row, then `Example Seller B` and `229` in the second. Set both to **Exact item, available at this price**. Leave extra protection off. |
| 0:24 | Choose **Compare quotes**. | Seller A’s $219 total beats Seller B’s $229 by $10. |
| 0:29 | Change A’s status to **Unavailable by my deadline**. | The result updates automatically. Seller B now has the only confirmed total at $229. |

The video hides the research form. To reproduce that layout, restart with `DEALS_MODE=fixture COMPARISON_MODE=off node src/server.ts`. Return to `npm run demo` for the next exercise.

## Compare this listing

1. Scroll up to **Research buying options** or open the [Scarlett worksheet](http://127.0.0.1:3000/cards/scarlett-2i2/compare). Replace the text under **What matters to you?** with `Open-box only, under $120`. Leave the ZIP blank and choose **Find buying options**.
2. Under **Alternatives**, choose **Compare this listing** on the $99 example. Focus moves to **Item price** in the first unused option. Any quotes you already entered stay in place.
3. Enter `8` for **Shipping** and press Tab. **Known subtotal** rises to $107. The original listing still shows $99. **Still needed** lists the missing costs. Enter `0` only for a charge you know is included.
4. Choose **Compare quotes**. Example listings stay **Estimate only** and never rank. Use **Clear this option** to remove the estimate.

Your quotes and estimates stay in this tab. Reloading clears them. **Find buying options** sends your prompt and optional ZIP to the local server, so leave personal details out of the prompt.

## Try a different purchase

**Camera bodies.** Open the [Sony a7 V](http://127.0.0.1:3000/cards/sony-a7-v) and follow the links to Canon and Nikon. Consider lens replacement costs before choosing a system. Compare body-only quotes separately from kits.

**Imports and price matches.** Open the [Nord Electro 7 HP worksheet](http://127.0.0.1:3000/cards/nord-electro-7-hp/compare). Check for the HP model with Kawai hammer action. In example mode, choose **Find buying options**, then **Compare this listing** and set **Fulfillment** to **Import to the US** to see the duty field and import checklist.

- **Import.** In [local live mode](../README.md#research-a-live-purchase), choose **Check retailer pages** and **Compare this listing** for an in-stock HP from abroad. For a USD listing, select **Import to the US**. Enter shipping, destination tax, duty and other fees in the listing currency. Verify US delivery, warranty and regional compatibility. For foreign currencies, check the exchange rate, its timestamp and conversion fees. Enter the final USD charge separately, confirm the import terms and set **Exact item, available at this price**.
- **US price match.** In a separate Guitar Center row, select **Proposed price match**. The worksheet calls for a dated ad from an authorized US dealer for the identical in-stock item. A foreign listing alone is insufficient. Leave **Needs confirmation** selected until the seller approves. Then enter the approved checkout total, check **The US seller approved this price match** and confirm availability. Changing the price clears approval.

## Check the API locally

With `npm run demo` running, issue a store check from a second terminal. The request origin must match the address and port you use.

```sh
curl -fsS http://127.0.0.1:3000/api/offers/check \
  -H 'Origin: http://127.0.0.1:3000' \
  -H 'Content-Type: application/json' \
  -d '{"cardId":"scarlett-2i2"}' |
  node -e 'let s=""; process.stdin.on("data", c => s+=c).on("end", () => {
    const r=JSON.parse(s)
    console.log(r.mode, r.offers.length, r.checkedAt, r.reused ?? false)
  })'
```

Expect `fixture`, an offer count of `2`, a timestamp and a reuse flag. Run it again within the default cache window. The timestamp stays the same and the flag reads `true`. See [the lookup contract](api.md#the-lookup-response).

## Add a recommendation

1. In [src/cards.ts](../src/cards.ts), copy an entry in `products` and choose a unique, URL-friendly `id`. Set `productName`, write a claim readers can check against `sourceUrl`, and choose model `aliases` and a `profile` for the intended variant.
2. Put the ordinary retailer link first in `targets`. The server derives the card’s `retailerUrl` and `merchant` from this URL, dropping a leading `www.` from the domain. The browser sends only the card ID for a retailer check.
3. For each [seller target](architecture.md#retailer-prices-and-stock), choose the original currency and supply the seller’s SKU for `json-ld` or `microdata`. Use `manual` for a link that shoppers check themselves.
4. Use `npm run demo` and open `/cards/your-id`. Check the source, retailer link and comparison page. For a new category, review [the templates](../src/reader/page.ts) and [model matching](../src/models.ts).
5. Add [catalog coverage](../test/catalog.test.ts) and [offline seller fixtures](../test/retailer-snapshots.test.ts), then run [the offline checks](../README.md#verify-a-change). Keep sample offers labeled and use reserved example domains in tests.

## If something looks wrong

| Symptom | Next check |
|---|---|
| Port 3000 is busy | Use `PORT=3001 npm run demo` and change both the URL and Origin to port 3001. |
| No research form | Restart locally with `npm run demo`. Hosted, Docker preview and pilot runs omit research. |
| A lower quote is missing from the result | Check the seller, offer status, USD total and any required protection amount. An import or price match may need confirmation again after an edit. |
| A request returns 403 | Make the URL and Origin identical, including the hostname and port. See [request requirements](api.md#post-requests). |

To try live research, stop the demo, configure [local credentials](configuration.md#local-credentials) and run `npm start`. Keep credentials on the server. Live checks consume a [provider allowance](provider-access.md).
