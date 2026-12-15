<details>
<summary>Relevant source files</summary>

- [src/reader/page.ts](../../src/reader/page.ts)
- [src/reader/compare.js](../../src/reader/compare.js)
- [src/reader/client.js](../../src/reader/client.js)
- [test/compare.test.ts](../../test/compare.test.ts)
- [test/reader.test.ts](../../test/reader.test.ts)
</details>

# Compare checkout quotes

**Compare quotes** ranks confirmed totals in the browser. The shopper decides which offers match the product and deadline. No search request or AI call is needed to calculate the result.

```mermaid
sequenceDiagram
    participant R as Reader
    participant B as Worksheet
    participant Q as compareQuotes
    R->>B: Enter A at $219 and B at $229
    R->>B: Confirm both and compare
    B->>Q: Pass rows and protection choice
    Q->>Q: Validate amounts and status
    Q->>Q: Sort eligible totals in cents
    Q-->>B: A leads by $10
    B-->>R: Show lowest total and runner-up
    R->>B: A misses the delivery deadline
    B->>Q: Recompute on field change
    Q-->>B: Only B qualifies at $229
    B-->>R: Show B and explain exclusion of A
```

## Read the result

| Input | Effect |
|---|---|
| Confirmed seller and positive checkout total | Eligible when all selected costs are known |
| Pending, unavailable, different item or ineligible price | Excluded with an explanation |
| Extra protection selected | Every ranked quote needs a plan amount. Zero is valid for a free plan. |
| Same lowest total | The worksheet names the tied sellers. |

[The page template](../../src/reader/page.ts) supplies the form. [src/reader/compare.js:18-63](../../src/reader/compare.js#L18-L63) calculates in integer cents. [src/reader/compare.js:74-120](../../src/reader/compare.js#L74-L120) updates a displayed decision on a committed change, keeping half-typed numbers out of the ranking.

A retailer-link click can send an event through [src/reader/client.js](../../src/reader/client.js). The quote values stay in the tab. Reloading starts a new worksheet.

**Try it** · Run `node --test test/compare.test.ts test/reader.test.ts`. [test/compare.test.ts](../../test/compare.test.ts) covers pricing and [test/reader.test.ts](../../test/reader.test.ts) covers presentation.

[All sequence diagrams](README.md) · [Next guide — Report an outcome](feedback.md)
