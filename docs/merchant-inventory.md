# Check seller prices and stock

Start [local live research](configuration.md#local-credentials) and open [Research any product](http://127.0.0.1:3000/discover). Choose **New** and leave seller checks enabled. Check every destination in the preview. The app reads only those pages after approval. Unrecognized configurations still get a web search.

| Product | Configuration and part number | Market and expected seller |
| --- | --- | --- |
| Sony a7 V | Body only, leave the part number blank | US · Glazer’s and PROCAM |
| Sony a7 V | Body only, ILCE-7M5 | Japan · GIGA, domestic model with Japanese menus |
| Nord Electro 7 HP | Leave both fields blank | US · Guitar Center, UK · Andertons, Germany · Thomann |
| MacBook Pro M6 | 24GB 1TB, MHWX4LL/A | US · Abt |
| MacBook Pro M5 Pro | 24GB 1TB, MGDN4LL/A | US · Abt |

The preview is authoritative. Stock and price can change independently. **Confirm condition** means the seller did not establish the requested condition. A sold-out listing has no usable price. Review currency, region, warranty, delivery and tax separately. Search links remain unranked. The app never adds an item to a cart.

## Connect a merchant export

An operator can supply one trusted merchant’s current inventory without adding a product card. This is a local file import. The merchant or operator must update the file. The app has no scheduled sync.

1. Save a UTF-8 JSON export to `inventory/current.json` under the repository root. Run `git check-ignore inventory/current.json` before writing real data. Keep credentials, personal information, tracking parameters and private inventory identifiers out of the export. Matching fields and links can appear in the browser.
2. Set `MERCHANT_FEED_FILE=inventory/current.json` and `MERCHANT_FEED_HOST=shop.example` in `.local.env`. Replace the example host with the seller’s exact lowercase hostname. Restart with `npm start`.
3. Enter the matching name, manufacturer part number, configuration, condition and market. Confirm that the preview names the local feed. No file path or inventory data goes to the search provider. The approved search still sends the product query.
4. Replace the file atomically as stock changes. Each approved check opens it again. Remove both settings and restart to disconnect it.

This fictional example has expired. Use real observation and expiry times in UTC for a live check.

```json
{
  "version": 1,
  "offers": [
    {
      "name": "Orbit headphones",
      "partNumber": "OM-42",
      "variant": "Black",
      "sku": "OM-BLK",
      "market": "US",
      "currency": "USD",
      "condition": "new",
      "stock": "in_stock",
      "price": "79.50",
      "url": "https://shop.example/products/om-42",
      "observedAt": "2026-01-02T11:30:00Z",
      "expiresAt": "2026-01-02T12:30:00Z"
    }
  ]
}
```

- Use a regular file of at most 2 MiB and 5,000 offers. Avoid duplicate keys. More than ten matches makes the feed unavailable for that request.
- Match name, part number and optional variant exactly, ignoring case. Omit an unused variant on both sides. Use the market’s currency. An open-box offer needs `"condition": "open-box"` and a distinct public `unitId`. Omit that field for new items. Keep each SKU and unit pair unique.
- Use a unique canonical HTTPS product URL on the configured host with a simple path and no query or fragment. File links are displayed, never fetched by the server.
- Provide a positive unconditional price string in major units, either whole or with two decimal places. Use whole yen for JPY. Keep loyalty points and trade-ins separate. Use `in_stock` or `out_of_stock` and supply the price for either. The reader hides sold-out prices.
- The observation must be less than 24 hours old and unexpired. A newer observation for the same unit replaces older evidence. At the same time, sold-out status takes precedence and conflicting prices are suppressed.

See the [API](api.md#product-discovery), [importer](../src/merchant-inventory.ts) and [contract tests](../test/merchant-inventory.test.ts) for the validation rules.
