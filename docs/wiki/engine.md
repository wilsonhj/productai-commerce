<details>
<summary>Relevant source files</summary>

- [src/engine/case.ts](../../src/engine/case.ts)
- [src/contract.ts](../../src/contract.ts)
- [test/engine-case.test.ts](../../test/engine-case.test.ts)
- [src/app.ts](../../src/app.ts)
- [src/reader/compare.js](../../src/reader/compare.js)
</details>

# Evaluate a purchase case

The purchase-case engine is an offline TypeScript library. It compares structured paths to the same item. The current [HTTP application](../../src/app.ts) and [browser worksheet](../../src/reader/compare.js) run independently of this library.

```mermaid
sequenceDiagram
    participant T as Test or caller
    participant E as compareCase
    participant V as checkCase
    participant P as Path assessment
    T->>E: PurchaseCase with paths and evidence
    E->>V: Validate amounts, IDs and references
    alt Invalid record
        V-->>E: Validation errors
        E-->>T: Throw invalid purchase case
    else Valid record
        V-->>E: No errors
        loop Each purchase path
            E->>P: Check identifiers and variant
            P->>P: Evaluate eligibility, stock and costs
            P-->>E: Total or exclusion reason
        end
        E->>E: Sort eligible totals and select fallback
        E-->>T: Ranked and unranked paths, price gap
    end
```

## Work through an example

Run `node --test test/engine-case.test.ts`. The first test, [“eligible matching paths with confirmed totals are ranked by cash total”](../../test/engine-case.test.ts), compares three example laptop quotes. The first two totals are 305,200 and 310,500 cents. The engine returns a gap of 5,300 cents, or **$53**.

[The data model](../../src/engine/case.ts) distinguishes the item, purchase date, destination, purchase paths and their supporting evidence. A case may also carry store checks defined by [src/contract.ts](../../src/contract.ts).

| Question | Function |
|---|---|
| Do the evidence references and amounts make sense? | [`checkCase`](../../src/engine/case.ts) catches inconsistent or missing references, duplicate path IDs and invalid amounts. |
| Is this the same item? | [`relationOf`](../../src/engine/case.ts) compares identifiers, condition and required variants. |
| Is the path rankable? | [`assess`](../../src/engine/case.ts) separates unsupported imports, exclusions, sold-out items, uncertain eligibility and incomplete or estimated costs. |
| What wins? | [`compareCase`](../../src/engine/case.ts) ranks cash totals. Credits stay separate. A single ranked path has no fallback or calculated saving. |

The caller supplies the evidence. This library neither checks inventory online nor places an order. The broader [platform proposal](../../docs/superpowers/specs/2026-12-07-purchase-decision-engine-design.md) describes future integrations.

[All sequence diagrams](README.md) · [Next guide — Check store savings](store-check.md)
