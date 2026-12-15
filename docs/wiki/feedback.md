<details>
<summary>Relevant source files</summary>

- [src/app.ts](../../src/app.ts)
- [src/reader/client.js](../../src/reader/client.js)
- [src/feedback.ts](../../src/feedback.ts)
- [src/deals/live.ts](../../src/deals/live.ts)
- [src/deals/budget.ts](../../src/deals/budget.ts)
- [test/feedback.test.ts](../../test/feedback.test.ts)
</details>

# Report an outcome

A click records interest. Only a reader who explicitly reports a checkout result can send that outcome to SimplyCodes. Fixture mode never issues feedback tokens.

```mermaid
sequenceDiagram
    participant R as Reader
    participant B as Browser
    participant C as Commerce
    participant F as Feedback
    participant P as SimplyCodes MCP
    C->>F: Bind eligible live offer to reader
    F-->>C: Opaque token valid for 30 minutes
    C-->>B: Offer and feedback token
    R->>B: Confirm a checkout outcome
    B->>C: POST /api/outcomes
    C->>F: Check session, token and outcome
    alt Invalid, expired or conflicting
        F-->>C: Unavailable or conflict
    else Same completed submission
        F-->>C: Return saved receipt
    else First valid submission
        F->>P: Request report within pilot allowance
        P-->>F: Receipt or uncertain result
        F->>F: Save final status
        F-->>C: Receipt status
    end
    C-->>B: Show outcome status
```

## Trace a report

- `checkOffers` in [src/app.ts](../../src/app.ts) issues a token only for an eligible live offer when feedback is enabled. [src/reader/client.js](../../src/reader/client.js) waits for the reader’s choice.
- [src/feedback.ts](../../src/feedback.ts) binds that token to the reader session, card, merchant and internal offer reference. A different reader or expired token gets an unavailable response. An overlapping submission gets a conflict, and so does a different outcome sent after one has been recorded. Only the same outcome sent again returns the saved receipt.
- [src/deals/budget.ts](../../src/deals/budget.ts) can stop a pilot report before dispatch. [src/deals/live.ts](../../src/deals/live.ts) verifies the receipt. If delivery is uncertain, Commerce reports `unknown` and avoids another write.

Receipts live in process memory. Restarting the server invalidates outstanding tokens. A repeated completed report does not raise the recorded feedback count.

**Try it** · Run `node --test test/feedback.test.ts`. [test/feedback.test.ts](../../test/feedback.test.ts) exercises these states without a live write.

[All sequence diagrams](README.md) · [Next guide — Evaluate a purchase case](engine.md)
