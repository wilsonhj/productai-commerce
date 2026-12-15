<details>
<summary>Relevant source files</summary>

- [src/cards.ts](../../src/cards.ts)
- [src/app.ts](../../src/app.ts)
- [src/deals/cache.ts](../../src/deals/cache.ts)
- [src/deals/live.ts](../../src/deals/live.ts)
- [src/deals/result.ts](../../src/deals/result.ts)
- [src/reader/client.js](../../src/reader/client.js)
- [test/cache.test.ts](../../test/cache.test.ts)
</details>

# Check store savings

A reader can inspect the product and follow the retailer link even if savings checks are unavailable. The server contacts a provider only after an explicit check in live mode. The browser sends the card ID. Commerce resolves the merchant from its catalog.

```mermaid
sequenceDiagram
    participant R as Reader
    participant B as Browser
    participant C as Commerce
    participant D as Deals adapter
    participant P as SimplyCodes MCP
    R->>B: Open recommendation
    B->>C: GET /cards/scarlett-2i2
    C-->>B: Card, source and retailer link
    R->>B: Check store savings
    B->>C: POST /api/offers/check with card ID
    C->>C: Resolve merchant and count check
    C->>D: Look up this store
    alt Stored answer still valid
        D-->>C: Original check time, reused flag
    else Example data
        D-->>C: Labeled sample offers
    else Fresh live check
        par Checkout
            D->>P: axioms_resolve_checkout
            P-->>D: Checkout evidence
        and Optional verification
            D->>P: get_merchant_verification if available
            P-->>D: Store evidence if usable
        end
        D->>D: Validate results and destinations
        D-->>C: Store answer for this card
    end
    C-->>B: Offer status, timestamps and links
    B-->>R: Show evidence and store scope
```

## What to check

- **Identity.** The two included cards share a merchant. Resolve it in [src/cards.ts](../../src/cards.ts) and follow the request into `checkOffers` in [src/app.ts](../../src/app.ts).
- **Freshness.** [src/deals/cache.ts](../../src/deals/cache.ts) shares an in-flight lookup. Only a stored response gets `reused: true`. The default local lifetime is 900 seconds, capped by the provider’s expiry.
- **Failure.** `lookupMerchant` in [src/deals/live.ts](../../src/deals/live.ts) keeps checkout evidence when optional verification fails. A checkout error still fails the check. [src/deals/result.ts](../../src/deals/result.ts) filters the response before [src/reader/client.js](../../src/reader/client.js) displays it.

A past test describes the store. Only checkout can establish whether the selected item qualifies.

**Try it** · Run `node --test test/cache.test.ts test/deals.test.ts`. See [test/cache.test.ts](../../test/cache.test.ts) for reuse and expiration cases.

[All sequence diagrams](README.md) · [Next guide — Research buying options](research.md)
