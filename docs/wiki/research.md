<details>
<summary>Relevant source files</summary>

- [src/comparison-settings.ts](../../src/comparison-settings.ts)
- [src/app.ts](../../src/app.ts)
- [src/comparison.ts](../../src/comparison.ts)
- [src/comparison-ai.ts](../../src/comparison-ai.ts)
- [src/reader/compare.js](../../src/reader/compare.js)
- [test/comparison-http.test.ts](../../test/comparison-http.test.ts)
</details>

# Research buying options

On a local server, **Find buying options** searches for the catalog item and alternatives. It can return leads even if no AI recommendation is available. Hosted and pilot readers can still compare quotes manually.

```mermaid
sequenceDiagram
    participant B as Browser
    participant C as Commerce
    participant S as Serper
    participant A as Claude advisor
    B->>C: POST /api/comparison
    C->>C: Check card, prompt and optional ZIP
    alt Local fixture
        C->>C: Filter example listings
    else Local live research
        C->>C: Check concurrency and allowance
        C->>S: Product and category queries
        S-->>C: Shopping listings
        C->>C: Filter by price, condition and relevance
        opt Retailer scope available
            C->>S: Search scoped retailer pages
            S-->>C: Policy and listing snippets
        end
        C->>C: Match evidence to eligible listings
        opt Advisor enabled and listings available
            C->>A: Priorities, options and evidence status
            A-->>C: Candidate IDs and reason labels
            C->>C: Keep only validated picks
        end
    end
    C-->>B: Listings, evidence, notice and optional picks
```

## Follow the request

[The settings module](../../src/comparison-settings.ts) allows automatic research only on loopback with matching deals and comparison modes. In [src/reader/compare.js](../../src/reader/compare.js), `initAutomaticComparison` sends one card ID, a prompt of up to 600 characters and an optional five-digit US ZIP. It never includes the checkout worksheet.

[The handler](../../src/app.ts) admits one live run at a time and up to 20 live runs per process. A `429` with `busy` means another run is active. An `allowance_used` response means the process has exhausted its allowance.

[The search adapter](../../src/comparison.ts) uses up to two shopping searches and one search for retailer evidence. A listing price may omit fees. A published return policy says nothing about stock. Check `needs_confirmation` fields with the retailer.

## Reproduce a result

In default fixture mode, enter **Open-box only, under $120**. The $99 alternative is the only match. Change the budget to $80 to see an empty list. The worksheet remains available.

[The advisor](../../src/comparison-ai.ts) can select up to three distinct listings with approved reasons. If it fails, Commerce still returns the search results.

**Try it** · Run `node --test test/comparison-http.test.ts test/comparison-preferences.test.ts`. [test/comparison-http.test.ts](../../test/comparison-http.test.ts) covers request validation and advisor failure.

[All sequence diagrams](README.md) · [Next guide — Compare checkout quotes](quotes.md)
