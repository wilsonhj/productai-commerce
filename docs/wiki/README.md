# Commerce developer wiki

[Run the example](../../README.md#run-it) · [Follow the demo](../tour.md) · [API](../api.md) · [Architecture](../architecture.md)

Choose an action to see its sequence diagram, implementation and test command. Each diagram has a text walkthrough and a collapsible list of source files.

| Action | What you’ll learn | Execution boundary |
|---|---|---|
| [1. Check store savings](store-check.md) | How one card maps to a store, when cached evidence is reused and where verification can fail | Browser → Node → fixture or SimplyCodes |
| [2. Research buying options](research.md) | What the prompt sends, which listings qualify and how an optional advisor selects IDs | Local server → fixture or Serper, optional Claude |
| [3. Compare checkout quotes](quotes.md) | How a deadline changes which confirmed price wins | Browser tab only |
| [4. Report an outcome](feedback.md) | How one reader can submit a result once and receive a receipt | Eligible live offer → Node → SimplyCodes |
| [5. Evaluate a purchase case](engine.md) | How structured evidence, item identity and eligibility affect ranking | Offline TypeScript library |

## Which code should I change?

- **What readers see** lives in [page templates](../../src/reader/page.ts), [the savings panel](../../src/reader/client.js) and [the worksheet](../../src/reader/compare.js).
- **Which products appear** comes from [the card catalog](../../src/cards.ts). See [how to add one](../tour.md#add-a-recommendation).
- **Which requests run** depends on [server startup](../../src/server.ts), [comparison settings](../../src/comparison-settings.ts) and [pilot limits](../../src/pilot.ts).
- **Which quote wins** depends on the caller. The browser uses `compareQuotes`. Structured purchase cases use `compareCase`. The [guided Codex workflow](../purchase-decisions.md) has its own calculator.

These pages use the scanner, page structure and source-link tools from [DeepWiki-Open](https://github.com/wilsonhj/deepwiki-open/tree/9470ec90ed4bcac1e4b2abdb586cc30295ce29c0/api/services/wiki). They are plain Markdown with Mermaid diagrams. When a flow changes, update its diagram, links and example alongside the corresponding test.
