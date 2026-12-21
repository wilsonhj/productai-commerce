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

## Estimate landed costs

In [Research any product](http://127.0.0.1:3000/discover), choose two prices for delivery to the same destination. The home price determines the currency used for every extra charge. Use [the exchange rate](api.md#reference-rates) to convert the second item. Keep an eye on the model, condition and language warnings.

1. Enter shipping, additional tax or VAT, and handling costs on each side. Exclude tax already included in the sticker price. Use the seller or carrier’s quote for any import duty. EU market labels alone cannot confirm where an item ships from. For two different EU markets, select the zero-duty checkbox only after confirming shipment within the EU customs union and free circulation of the goods. Otherwise enter the quoted duty or leave it blank.
2. A sticker price abroad often includes that market’s VAT or consumption tax. If the seller confirms removal for export, enter its rate under **VAT in foreign price**. The worksheet takes it off the converted item before the card fee, the totals and the break-even amount, and shows the item before VAT. Enter 0% when the seller keeps it or the price already excludes it.
3. For different currencies, enter the card fee percentage on the converted item price. If the exchange rate already incorporates the fee, enter zero. Put any additional fees on shipping or tax under other fees.
4. Leave uncertain charges blank. Use **Set blank charges to zero** only when you know every remaining charge is included or free. **Clear charges** resets the worksheet.
5. Compare both estimates. The break-even amount covers **all** charges on the second item, including those already entered. Check warranty, returns, destination eligibility and delivery separately.

For example, a USD 2,500 local item with no extras and a JPY 300,000 item at 150 yen per dollar have a USD 500 sticker-price difference. A 3% card fee adds USD 60. With USD 20 shipping and all other charges explicitly zero, the import estimate is USD 2,080. The two totals match at USD 500 in total import charges.

Amounts may be pasted with surrounding spaces, a percentage may end in %, and a decimal comma is accepted where it cannot be a thousands separator (`12,50`, not `1,000`).

Changing either offer clears the entries. A manual rate stays in use during a reference request and after a failed request. Refreshing an ECB rate hides the estimate until a valid rate is available. A new rate for the same offers keeps the entered charges and recalculates the item and card fee. Recheck tax, duty and fees that depend on the item value. No charges or prices leave the tab.
