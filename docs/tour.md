# From a recommendation to a checkout decision

[All guides](README.md#start-with-a-task) · [Watch the tour](https://cdn.jsdelivr.net/gh/wilsonhj/productai-commerce@3adf4b3585c63b20118faa0d6b8fae8c6e9839e8/docs/media/commerce-tour.mp4) · [Architecture](architecture.md)

[Start the app](../README.md#run-it) with Node.js 24 and the default settings. Look for **Example data**. You can follow the captioned 40-second video and try the listing exercise without API keys.

## Follow the demo

The tour uses example data and on-screen captions. It shows the manual worksheet with automatic research off. Run `COMPARISON_MODE=off npm start` to reproduce that layout, or use the default server and scroll past the research form.

| Time | What to do | What to look for |
|---|---|---|
| 0:00 | Decide whether the $219 offer is the better buy. | You need the total and a delivery deadline. |
| 0:04 | Open the [Scarlett 2i2 card](http://127.0.0.1:3000/cards/scarlett-2i2). | The two mic preamps explain the recommendation. Follow the manufacturer link to check the specs. |
| 0:09 | Choose **Check store savings**. | One of two example offers passed its last test. A store result cannot confirm this particular cart. |
| 0:15 | Choose **Compare buying options**. Enter $219 for Example Seller A and $229 for Example Seller B. | Include all required charges. Set both statuses to **Exact item, available at this price**. Leave extra protection off. |
| 0:24 | Choose **Compare quotes**. | The result reads `Example Seller A has the lowest confirmed total at $219.00. Example Seller B is $229.00 ($10.00 more).` |
| 0:29 | Change A’s status to **Unavailable by my deadline**. | The worksheet updates automatically. The result reads `Example Seller B is the only confirmed total at $229.00.` followed by `Example Seller A: unavailable by your deadline.` |
| 0:35 | Start a local copy with Node 24. | After installation, the example works without a provider or model key. |

**Explore listings first.** On the Scarlett 2i2 comparison page with local fixture research enabled, try **Open-box only, under $120** and select **Find buying options**. The $99 example is an alternative. Verify its model and condition before entering a checkout quote.

**Privacy tip.** The quote calculation happens in this page. Reloading clears your entries. The optional research form sends its own prompt and optional ZIP to the server, so leave personal details out of that prompt.

## Try a different purchase

- On the [Sony a7 V](http://127.0.0.1:3000/cards/sony-a7-v), follow the links to Canon and Nikon. Compare shooting needs and lens costs before selecting one model. Keep body-only quotes separate from kits.
- On the [Nord Electro 7 HP](http://127.0.0.1:3000/cards/nord-electro-7-hp), check the key action. In [local live mode](../README.md#research-a-live-purchase), select **Check retailer pages**. Confirm stock and export eligibility, then include shipping, duties, tax and currency fees in the delivered USD quote. Keep any price match pending until approved.

## Check the API locally

With the default example server running, issue a store check from a second terminal. The request origin must match the address and port you use.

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

A fresh fixture returns `mode` equal to `fixture` and two offers. Repeating the check within the default cache window returns the original check time and `reused: true`. See [the lookup contract](api.md#the-lookup-response).

## Add a recommendation

1. In [src/cards.ts](../src/cards.ts), copy a card and give it a unique, URL-friendly `id`. Write the product name and a claim readers can check against `sourceUrl`.
2. Set `retailerUrl` to the product page and `merchant` to the exact store domain. The server looks up that domain from the card ID. The browser cannot override the merchant.
3. Use `npm run dev` and open `/cards/your-id`. Check the specs link, retailer link and comparison page. The current category and illustration assume recording gear. For another category, review [the templates](../src/reader/page.ts) and [search matching](../src/comparison.ts).
4. Add coverage for the card and check assertions that depend on the catalog size. Run [the offline checks](../README.md#verify-a-change). Keep sample offers labeled and use reserved example domains in tests.

## If something looks wrong

| Symptom | Next check |
|---|---|
| Port 3000 is busy | Use `PORT=3001 npm start` and change both the URL and Origin to port 3001. |
| No research form | Restart locally with the default fixture settings. Hosted, Docker preview and pilot runs omit research. |
| A lower quote is missing from the result | Check offer status, seller name, positive checkout total and any required protection amount. An unknown amount stays unknown. |
| A request returns 403 | Make the URL and Origin identical, including the hostname and port. See [request requirements](api.md#post-requests). |

To move from examples to live evidence, start with [provider access](provider-access.md) and the [configuration reference](configuration.md). Keep credentials on the server. Live checks consume an allowance.
